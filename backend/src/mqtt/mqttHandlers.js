// ============================================================
// MQTT HANDLERS - BACKEND
// Menerima pesan dari ESP32 dan meneruskannya ke Socket.IO
// + Alert berbasis setpoint runtime
// + Window stats untuk pompa & misting
// ============================================================

const { PUBLISH_TOPICS } = require('../config/mqttTopics');
const { log } = require('../utils/logger');
const socketManager = require('../websocket/socketManager');
const alertService = require('../services/alertService');
const telegramService = require('../services/telegramService');
const googleSheets = require('../services/googleSheets');

// ============================================================
// STATE TERBARU
// ============================================================
const latestState = {
    sensor: {},
    actuator: {},
    system: {
        mode:     'AUTO',
        temp_min: 15.0,
        temp_max: 35.0,
        soil_on:  55.0,
        soil_off: 65.0,
    },
    lastUpdate: null,
    online: false,
};

// ============================================================
// WINDOW STATS AKTUATOR
// Menghitung kejadian ON (count) dan durasi ON (ms)
// sejak log terakhir.
// ============================================================
const actuatorWindow = {
    pumpOnCount:      0,
    pumpOnMs:         0,
    pumpStartTime:    null,
    prevPump:         0,
    mistingOnCount:   0,
    mistingOnMs:      0,
    mistingStartTime: null,
    prevMisting:      0,
};

// ============================================================
// THRESHOLD FIXED
// ============================================================
const FIXED = {
    humOptMin: 60, humOptMax: 80, humHardMin: 30, humHardMax: 95,
    luxOptMin: 3000, luxOptMax: 5000, luxHardMin: 500, luxHardMax: 8000,
};

// ============================================================
// HELPER
// ============================================================
function isValidPayload(data) {
    return data !== null && typeof data === 'object' && !Array.isArray(data);
}

function updateActuatorWindow(data) {
    const now = Date.now();

    // Pompa
    const pump = (data.water_pump === 1 || data.water_pump === true) ? 1 : 0;
    if (pump === 1 && actuatorWindow.prevPump === 0) {
        actuatorWindow.pumpOnCount++;
        actuatorWindow.pumpStartTime = now;
    } else if (pump === 0 && actuatorWindow.prevPump === 1) {
        if (actuatorWindow.pumpStartTime) {
            actuatorWindow.pumpOnMs += (now - actuatorWindow.pumpStartTime);
            actuatorWindow.pumpStartTime = null;
        }
    }
    actuatorWindow.prevPump = pump;

    // Misting
    const misting = (data.misting > 0) ? 1 : 0;
    if (misting === 1 && actuatorWindow.prevMisting === 0) {
        actuatorWindow.mistingOnCount++;
        actuatorWindow.mistingStartTime = now;
    } else if (misting === 0 && actuatorWindow.prevMisting === 1) {
        if (actuatorWindow.mistingStartTime) {
            actuatorWindow.mistingOnMs += (now - actuatorWindow.mistingStartTime);
            actuatorWindow.mistingStartTime = null;
        }
    }
    actuatorWindow.prevMisting = misting;
}

function getActuatorWindowSnapshot() {
    const now = Date.now();

    // Tambahkan durasi yang masih ongoing
    let pumpOnMs = actuatorWindow.pumpOnMs;
    if (actuatorWindow.pumpStartTime) {
        pumpOnMs += (now - actuatorWindow.pumpStartTime);
    }

    let mistingOnMs = actuatorWindow.mistingOnMs;
    if (actuatorWindow.mistingStartTime) {
        mistingOnMs += (now - actuatorWindow.mistingStartTime);
    }

    return {
        pump_on_count:      actuatorWindow.pumpOnCount,
        pump_on_ms:         pumpOnMs,
        misting_on_count:   actuatorWindow.mistingOnCount,
        misting_on_ms:      mistingOnMs,
        pump_ever_on:       (actuatorWindow.pumpOnCount > 0 || actuatorWindow.prevPump === 1) ? 1 : 0,
        misting_ever_on:    (actuatorWindow.mistingOnCount > 0 || actuatorWindow.prevMisting === 1) ? 1 : 0,
    };
}

function resetActuatorWindow() {
    // Jika masih ON saat reset, pertahankan start time
    const pumpStillOn    = actuatorWindow.prevPump === 1;
    const mistingStillOn = actuatorWindow.prevMisting === 1;

    actuatorWindow.pumpOnCount    = 0;
    actuatorWindow.pumpOnMs       = 0;
    actuatorWindow.pumpStartTime  = pumpStillOn    ? actuatorWindow.pumpStartTime    : null;

    actuatorWindow.mistingOnCount   = 0;
    actuatorWindow.mistingOnMs      = 0;
    actuatorWindow.mistingStartTime = mistingStillOn ? actuatorWindow.mistingStartTime : null;
}

// ============================================================
// HANDLE MQTT MESSAGE
// ============================================================
function handleMessage(topic, payload) {
    log('DEBUG', `📩 MQTT Message: ${topic}`, { payload });

    try {
        // ========================================================
        // 1. SENSOR DATA
        // ========================================================
        if (topic === PUBLISH_TOPICS.SENSOR) {
            const data = JSON.parse(payload);
            if (!isValidPayload(data)) {
                log('WARN', 'Invalid sensor data', { payload });
                return;
            }

            latestState.sensor = data;
            latestState.lastUpdate = Date.now();
            latestState.online = true;

            log('INFO',
                `📊 Sensor: temp=${data.temperature}, hum=${data.humidity}, ` +
                `lux=${data.lux}, soil=${data.soil_moisture}`);

            socketManager.broadcastSensorData(data);
            checkSensorAlerts(data);
            triggerGoogleLogging();
        }

        // ========================================================
        // 2. ACTUATOR STATUS
        // ========================================================
        else if (topic === PUBLISH_TOPICS.ACTUATOR) {
            const data = JSON.parse(payload);
            if (!isValidPayload(data)) {
                log('WARN', 'Invalid actuator data', { payload });
                return;
            }

            log('INFO',
                `⚙️ Actuator: fan=${data.fan}, led=${data.led}, ` +
                `misting=${data.misting}, pump=${data.water_pump}`);

            latestState.actuator = data;
            latestState.lastUpdate = Date.now();
            latestState.online = true;

            // Update statistik window
            updateActuatorWindow(data);

            socketManager.broadcastActuatorData(data);
        }

        // ========================================================
        // 3. SYSTEM STATUS
        // ========================================================
        else if (topic === PUBLISH_TOPICS.SYSTEM) {
            const data = JSON.parse(payload);
            if (!isValidPayload(data)) {
                log('WARN', 'Invalid system status', { payload });
                return;
            }

            const prevTempMin = latestState.system.temp_min;
            const prevTempMax = latestState.system.temp_max;
            const prevSoilOn  = latestState.system.soil_on;
            const prevSoilOff = latestState.system.soil_off;

            Object.assign(latestState.system, data);
            latestState.lastUpdate = Date.now();
            latestState.online = true;

            log('INFO',
                `🖥️ System: mode=${latestState.system.mode}, ` +
                `setpoint T=${latestState.system.temp_min}..${latestState.system.temp_max}°C, ` +
                `Soil=${latestState.system.soil_on}..${latestState.system.soil_off}%`);

            socketManager.broadcastSystemStatus(latestState.system);

            const setpointChanged =
                (data.temp_min !== undefined && data.temp_min !== prevTempMin) ||
                (data.temp_max !== undefined && data.temp_max !== prevTempMax) ||
                (data.soil_on  !== undefined && data.soil_on  !== prevSoilOn)  ||
                (data.soil_off !== undefined && data.soil_off !== prevSoilOff);

            if (setpointChanged &&
                latestState.sensor &&
                Object.keys(latestState.sensor).length > 0) {
                log('INFO', 'Setpoint berubah, re-check sensor alerts');
                checkSensorAlerts(latestState.sensor);
            }
        }

        // ========================================================
        // 4. ALERT
        // ========================================================
        else if (topic === PUBLISH_TOPICS.ALERT) {
            const message = payload.toString();
            const level = (message.includes('CRITICAL') || message.includes('FAIL'))
                ? 'CRITICAL'
                : 'WARNING';

            log('WARN', `🔔 Alert [${level}]: ${message}`);

            alertService.addAlert(level, message, 'esp32');
            socketManager.broadcastAlert(level, message);

            if (level === 'CRITICAL') {
                telegramService.sendAlert(level, message);
            }
        }

    } catch (error) {
        log('ERROR', `❌ Failed to process message from ${topic}`, {
            error: error.message,
            payload: payload,
        });
    }
}

// ============================================================
// CHECK SENSOR ALERTS
// ============================================================
function checkSensorAlerts(data) {
    if (!isValidPayload(data)) return;

    const { temperature, humidity, lux, soil_moisture } = data;
    const sys = latestState.system || {};

    const tempMin = Number.isFinite(sys.temp_min) ? sys.temp_min : 15.0;
    const tempMax = Number.isFinite(sys.temp_max) ? sys.temp_max : 35.0;
    const soilOn  = Number.isFinite(sys.soil_on)  ? sys.soil_on  : 55.0;
    const soilOff = Number.isFinite(sys.soil_off) ? sys.soil_off : 65.0;

    if (temperature !== undefined && Number.isFinite(temperature)) {
        const hardMin = tempMin - 8;
        const hardMax = tempMax + 8;

        if (temperature > hardMax || temperature < hardMin) {
            alertService.addAlert(
                'CRITICAL',
                `Suhu di luar batas aman: ${temperature.toFixed(1)}°C ` +
                `(setpoint ${tempMin}–${tempMax}°C)`,
                'sensor'
            );
        } else if (temperature > tempMax || temperature < tempMin) {
            alertService.addAlert(
                'WARNING',
                `Suhu di luar setpoint: ${temperature.toFixed(1)}°C ` +
                `(setpoint ${tempMin}–${tempMax}°C)`,
                'sensor'
            );
        }
    }

    if (humidity !== undefined && Number.isFinite(humidity)) {
        if (humidity > FIXED.humHardMax || humidity < FIXED.humHardMin) {
            alertService.addAlert(
                'CRITICAL',
                `Kelembapan di luar batas aman: ${humidity.toFixed(1)}%`,
                'sensor'
            );
        } else if (humidity > FIXED.humOptMax || humidity < FIXED.humOptMin) {
            alertService.addAlert(
                'WARNING',
                `Kelembapan di luar optimal: ${humidity.toFixed(1)}%`,
                'sensor'
            );
        }
    }

    if (lux !== undefined && Number.isFinite(lux)) {
        if (lux < FIXED.luxHardMin || lux > FIXED.luxHardMax) {
            alertService.addAlert(
                'WARNING',
                `Intensitas cahaya di luar batas: ${lux.toFixed(0)} lux`,
                'sensor'
            );
        }
    }

    if (soil_moisture !== undefined && Number.isFinite(soil_moisture)) {
        const hardMin = Math.max(10, soilOn - 20);

        if (soil_moisture < hardMin) {
            alertService.addAlert(
                'CRITICAL',
                `Tanah sangat kering: ${soil_moisture.toFixed(1)}% ` +
                `(threshold pompa ON: ${soilOn}%)`,
                'sensor'
            );
            telegramService.sendAlert(
                'CRITICAL',
                `Tanah sangat kering: ${soil_moisture.toFixed(1)}%`
            );
        } else if (soil_moisture < soilOn) {
            alertService.addAlert(
                'WARNING',
                `Tanah kering: ${soil_moisture.toFixed(1)}% ` +
                `(threshold pompa ON: ${soilOn}%)`,
                'sensor'
            );
        }
    }
}

// ============================================================
// GOOGLE SHEETS LOGGING
// ============================================================
let lastLogTime = 0;
const LOG_INTERVAL = 15000; // 15 detik
let isLogging = false;

async function triggerGoogleLogging() {
    const now = Date.now();
    if (now - lastLogTime < LOG_INTERVAL) return;
    if (isLogging) return;
    if (!latestState.sensor || !latestState.actuator) return;
    if (Object.keys(latestState.sensor).length === 0) return;
    if (Object.keys(latestState.actuator).length === 0) return;

    isLogging = true;
    try {
        const windowStats = getActuatorWindowSnapshot();

        const payload = {
            timestamp: new Date().toISOString(),
            ...latestState.sensor,
            ...latestState.actuator,
            ...windowStats,    // <-- tambahan statistik window
            mode: (latestState.system && latestState.system.mode) || 'AUTO',
        };

        if (latestState.sensor.timestamp) {
            payload.timestamp = latestState.sensor.timestamp;
        }

        await googleSheets.logData(payload);
        lastLogTime = now;

        // Reset window setelah berhasil log
        resetActuatorWindow();

        log('INFO',
            `📊 Google Sheets log OK | pump: count=${windowStats.pump_on_count}, ` +
            `ms=${windowStats.pump_on_ms} | misting: count=${windowStats.misting_on_count}, ` +
            `ms=${windowStats.misting_on_ms}`);
    } catch (error) {
        log('ERROR', '❌ Google Sheets logging error', {
            message: error.message,
        });
    } finally {
        isLogging = false;
    }
}

// ============================================================
// GET LATEST STATE
// ============================================================
function getLatestState() {
    return latestState;
}

module.exports = {
    handleMessage,
    getLatestState,
    latestState,
};