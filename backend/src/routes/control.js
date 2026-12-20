const express = require('express');
const router = express.Router();
const mqttClient = require('../mqtt/mqttClient');
const { SUBSCRIBE_TOPICS } = require('../config/mqttTopics');
const { validateControl } = require('../middleware/validation');
const { log } = require('../utils/logger');

// ============================================================
// KONSTANTA TOPIK
// ============================================================
// Jika nanti ingin dipindah ke config/mqttTopics.js, cukup
// import PUBLISH_TOPICS dari sana dan ganti referensi di bawah.
const TOPIC_SETPOINT = 'greenhouse/control/setpoint';

// ============================================================
// POST /api/control
// Menerima command kontrol dari frontend dan publish ke MQTT
// Body: { actuator, value, formattedValue, mqttTopic }
// ============================================================
router.post('/', validateControl, (req, res) => {
    const { actuator, value, formattedValue, mqttTopic } = req.body;

    // Log command yang diterima
    log('INFO', `📤 Control command: ${actuator} = ${value}`);

    // Validasi tambahan: pastikan actuator valid
    const validActuators = ['fan', 'led', 'misting', 'pump'];
    if (!validActuators.includes(actuator)) {
        return res.status(400).json({
            success: false,
            error: `Invalid actuator. Must be one of: ${validActuators.join(', ')}`
        });
    }

    // Pastikan formattedValue dan mqttTopic ada
    if (!formattedValue || !mqttTopic) {
        return res.status(400).json({
            success: false,
            error: 'Missing formattedValue or mqttTopic'
        });
    }

    // Publish ke MQTT
    const published = mqttClient.publish(mqttTopic, formattedValue);

    if (published) {
        log('INFO', `✅ Command published: ${mqttTopic} -> ${formattedValue}`);
        res.json({
            success: true,
            message: 'Command sent successfully',
            actuator: actuator,
            value: value,
            topic: mqttTopic,
            payload: formattedValue
        });
    } else {
        log('ERROR', `❌ Failed to publish command: ${actuator} = ${value}`);
        res.status(503).json({
            success: false,
            error: 'MQTT is not connected. Command not sent.'
        });
    }
});

// ============================================================
// POST /api/control/setpoint
// Update setpoint lingkungan (suhu & soil threshold) via MQTT.
// Body: { temp_min, temp_max, soil_on, soil_off }
//
// Firmware ESP32 subscribe topik greenhouse/control/setpoint
// dan menerima payload JSON:
//   {"temp_min":24,"temp_max":30,"soil_on":55,"soil_off":65}
//
// Rentang valid (sama dengan mqtt_manager.cpp):
//   temp_min : 5..40 °C
//   temp_max : 10..50 °C, harus > temp_min
//   soil_on  : 10..90 %, harus < soil_off
//   soil_off : 15..95 %
// ============================================================
router.post('/setpoint', (req, res) => {
    const body = req.body || {};
    const { temp_min, temp_max, soil_on, soil_off } = body;

    // --- 1. Pastikan semua field ada dan bertipe angka ---
    const fields = { temp_min, temp_max, soil_on, soil_off };
    for (const [key, val] of Object.entries(fields)) {
        if (typeof val !== 'number' || !Number.isFinite(val)) {
            return res.status(400).json({
                success: false,
                error: `Field '${key}' harus berupa angka valid`
            });
        }
    }

    // --- 2. Validasi rentang suhu ---
    if (temp_min < 5 || temp_min > 40) {
        return res.status(400).json({
            success: false,
            error: 'temp_min harus berada di rentang 5–40 °C'
        });
    }
    if (temp_max < 10 || temp_max > 50) {
        return res.status(400).json({
            success: false,
            error: 'temp_max harus berada di rentang 10–50 °C'
        });
    }
    if (temp_min >= temp_max) {
        return res.status(400).json({
            success: false,
            error: 'temp_min harus lebih kecil dari temp_max'
        });
    }

    // --- 3. Validasi rentang soil ---
    if (soil_on < 10 || soil_on > 90) {
        return res.status(400).json({
            success: false,
            error: 'soil_on harus berada di rentang 10–90 %'
        });
    }
    if (soil_off < 15 || soil_off > 95) {
        return res.status(400).json({
            success: false,
            error: 'soil_off harus berada di rentang 15–95 %'
        });
    }
    if (soil_on >= soil_off) {
        return res.status(400).json({
            success: false,
            error: 'soil_on harus lebih kecil dari soil_off (hysteresis)'
        });
    }

    // --- 4. Build payload JSON ---
    const payload = JSON.stringify({
        temp_min: Number(temp_min.toFixed(2)),
        temp_max: Number(temp_max.toFixed(2)),
        soil_on:  Number(soil_on.toFixed(2)),
        soil_off: Number(soil_off.toFixed(2))
    });

    // --- 5. Publish ke MQTT ---
    log('INFO', `📤 Setpoint update: ${payload}`);

    const published = mqttClient.publish(TOPIC_SETPOINT, payload);

    if (!published) {
        log('ERROR', `❌ Failed to publish setpoint (MQTT not connected)`);
        return res.status(503).json({
            success: false,
            error: 'MQTT is not connected. Setpoint not sent.'
        });
    }

    log('INFO', `✅ Setpoint published: ${TOPIC_SETPOINT} -> ${payload}`);

    // --- 6. Response ---
    res.json({
        success: true,
        message: 'Setpoint sent to ESP32',
        topic: TOPIC_SETPOINT,
        setpoint: {
            temp_min: Number(temp_min.toFixed(2)),
            temp_max: Number(temp_max.toFixed(2)),
            soil_on:  Number(soil_on.toFixed(2)),
            soil_off: Number(soil_off.toFixed(2))
        }
    });
});

// ============================================================
// GET /api/control/setpoint
// Ambil setpoint terakhir yang diketahui (dari state MQTT).
// Berguna untuk verifikasi atau jika frontend reload halaman.
// ============================================================
router.get('/setpoint', (req, res) => {
    const state = mqttClient.getLatestState ? mqttClient.getLatestState() : null;

    if (state && state.system &&
        state.system.temp_min !== undefined) {
        return res.json({
            success: true,
            source: 'mqtt-cache',
            setpoint: {
                temp_min: state.system.temp_min,
                temp_max: state.system.temp_max,
                soil_on:  state.system.soil_on,
                soil_off: state.system.soil_off
            }
        });
    }

    // Fallback: nilai default di firmware config.h
    return res.json({
        success: true,
        source: 'default',
        setpoint: {
            temp_min: 15.0,
            temp_max: 35.0,
            soil_on:  55.0,
            soil_off: 65.0
        },
        note: 'Belum ada data setpoint dari ESP32; menampilkan nilai default config.h'
    });
});

// ============================================================
// GET /api/control/status (opsional, untuk cek status aktuator terakhir)
// ============================================================
router.get('/status', (req, res) => {
    const state = mqttClient.getLatestState();
    if (state && state.actuator) {
        res.json({
            success: true,
            actuator: state.actuator
        });
    } else {
        res.json({
            success: false,
            error: 'No actuator state available'
        });
    }
});

module.exports = router;