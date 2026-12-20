// ============================================================
// DASHBOARD UI UPDATES
// Threshold status mengikuti setpoint runtime dari AppState.system
// ============================================================

// ============================================================
// FALLBACK DEFAULT (dipakai jika AppState.system belum terisi)
// Selaras dengan config.h firmware
// ============================================================
const FALLBACK_SETPOINT = {
    temp_min: 15.0,
    temp_max: 35.0,
    soil_on:  55.0,
    soil_off: 65.0,
};

// Threshold fixed untuk Hum dan Lux (tidak punya setpoint runtime)
const FIXED_THRESHOLDS = {
    hum: { optMin: 60,   optMax: 80,   hardMin: 30, hardMax: 95   },
    lux: { optMin: 3000, optMax: 5000, hardMin: 500, hardMax: 8000 },
};

const STATUS_CLASS = {
    normal:   'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300',
    warning:  'bg-yellow-100 text-yellow-700 dark:bg-yellow-900 dark:text-yellow-300',
    critical: 'bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300',
};

// ============================================================
// GET THRESHOLDS (dinamis dari AppState.system)
// ============================================================
function getThresholds() {
    const sys = AppState.system || {};

    const tempMin = Number.isFinite(sys.temp_min) ? sys.temp_min : FALLBACK_SETPOINT.temp_min;
    const tempMax = Number.isFinite(sys.temp_max) ? sys.temp_max : FALLBACK_SETPOINT.temp_max;
    const soilOn  = Number.isFinite(sys.soil_on)  ? sys.soil_on  : FALLBACK_SETPOINT.soil_on;
    const soilOff = Number.isFinite(sys.soil_off) ? sys.soil_off : FALLBACK_SETPOINT.soil_off;

    return {
        temp: {
            optMin:  tempMin,
            optMax:  tempMax,
            hardMin: Math.max(10, tempMin - 8),
            hardMax: Math.min(45, tempMax + 8),
        },
        hum: FIXED_THRESHOLDS.hum,
        lux: FIXED_THRESHOLDS.lux,
        soil: {
            optMin:  soilOn,
            optMax:  soilOff,
            hardMin: 25,
            hardMax: 92,
        },
    };
}

// ============================================================
// HELPER STATUS
// ============================================================
function getStatus(value, t, labels) {
    if (value < t.hardMin || value > t.hardMax) {
        return { level: 'critical', text: labels.critical || '🚨 Critical' };
    }
    if (value < t.optMin) {
        return { level: 'warning', text: labels.low || '⚠️ Low' };
    }
    if (value > t.optMax) {
        return { level: 'warning', text: labels.high || '⚠️ High' };
    }
    return { level: 'normal', text: labels.normal || '✅ Normal' };
}

function applyStatus(el, status) {
    if (!el) return;
    el.textContent = status.text;
    el.className = `text-xs px-2 py-0.5 rounded-full font-medium ${STATUS_CLASS[status.level]}`;
}

// ============================================================
// CHART
// ============================================================
let envChart = null;

function initChart() {
    const ctx = DOM.envChart?.getContext('2d');
    if (!ctx) return;
    envChart = new Chart(ctx, {
        type: 'line',
        data: {
            labels: AppState.chartData.labels,
            datasets: [
                { label: 'Temp °C',  data: AppState.chartData.temp, borderColor: '#ef4444', backgroundColor: 'rgba(239,68,68,0.1)',   fill: true, tension: 0.4, pointRadius: 1 },
                { label: 'Hum %',    data: AppState.chartData.hum,  borderColor: '#3b82f6', backgroundColor: 'rgba(59,130,246,0.1)',  fill: true, tension: 0.4, pointRadius: 1 },
                { label: 'Lux/100',  data: AppState.chartData.lux,  borderColor: '#eab308', backgroundColor: 'rgba(234,179,8,0.1)',   fill: true, tension: 0.4, pointRadius: 1 },
                { label: 'Soil %',   data: AppState.chartData.soil, borderColor: '#22c55e', backgroundColor: 'rgba(34,197,94,0.1)',   fill: true, tension: 0.4, pointRadius: 1 }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            scales: {
                x: { grid: { display: false }, ticks: { maxTicksLimit: 10, font: { size: 8 } } },
                y: { beginAtZero: true, max: 100, grid: { color: 'rgba(0,0,0,0.05)' } }
            },
            plugins: { legend: { display: false }, tooltip: { mode: 'index', intersect: false } }
        }
    });
    updateChartColors();
}

function updateChartColors() {
    if (!envChart) return;
    const isDark = document.documentElement.classList.contains('dark');
    envChart.options.scales.y.grid.color = isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)';
    envChart.update('none');
}

function updateChart(data) {
    if (!envChart) return;
    const now = new Date().toLocaleTimeString();
    AppState.chartData.labels.push(now);
    AppState.chartData.temp.push(data.temperature ?? 0);
    AppState.chartData.hum.push(data.humidity ?? 0);
    AppState.chartData.lux.push((data.lux ?? 0) / 100);
    AppState.chartData.soil.push(data.soil_moisture ?? 0);

    if (AppState.chartData.labels.length > AppState.maxChartPoints) {
        AppState.chartData.labels.shift();
        AppState.chartData.temp.shift();
        AppState.chartData.hum.shift();
        AppState.chartData.lux.shift();
        AppState.chartData.soil.shift();
    }

    envChart.data.labels = AppState.chartData.labels;
    envChart.data.datasets[0].data = AppState.chartData.temp;
    envChart.data.datasets[1].data = AppState.chartData.hum;
    envChart.data.datasets[2].data = AppState.chartData.lux;
    envChart.data.datasets[3].data = AppState.chartData.soil;
    envChart.update('none');
    if (DOM.chartUpdate) DOM.chartUpdate.textContent = `Updated: ${now}`;
}

// ============================================================
// SENSOR UI (status dinamis mengikuti setpoint)
// ============================================================
function updateSensorUI(data) {
    const T = getThresholds();

    if (data.temperature !== undefined) {
        DOM.tempValue.textContent = data.temperature.toFixed(1) + '°C';
        const status = getStatus(data.temperature, T.temp, {
            normal:   '✅ Normal',
            low:      '⚠️ Cold',
            high:     '⚠️ Hot',
            critical: '🚨 Critical',
        });
        applyStatus(DOM.tempStatus, status);
    }

    if (data.humidity !== undefined) {
        DOM.humValue.textContent = data.humidity.toFixed(1) + '%';
        const status = getStatus(data.humidity, T.hum, {
            normal:   '✅ Normal',
            low:      '⚠️ Dry',
            high:     '⚠️ Humid',
            critical: '🚨 Critical',
        });
        applyStatus(DOM.humStatus, status);
    }

    if (data.lux !== undefined) {
        DOM.luxValue.textContent = data.lux.toFixed(0) + ' lux';
        const status = getStatus(data.lux, T.lux, {
            normal:   '✅ Normal',
            low:      '⚠️ Low',
            high:     '⚠️ High',
            critical: '🚨 Dark',
        });
        applyStatus(DOM.luxStatus, status);
    }

    if (data.soil_moisture !== undefined) {
        DOM.soilValue.textContent = data.soil_moisture.toFixed(1) + '%';
        const status = getStatus(data.soil_moisture, T.soil, {
            normal:   '✅ Normal',
            low:      '⚠️ Dry',
            high:     '⚠️ Wet',
            critical: '🚨 Critical',
        });
        applyStatus(DOM.soilStatus, status);
    }

    const ts = new Date().toLocaleTimeString();
    if (DOM.tempTimestamp) DOM.tempTimestamp.textContent = ts;
    if (DOM.humTimestamp)  DOM.humTimestamp.textContent  = ts;
    if (DOM.luxTimestamp)  DOM.luxTimestamp.textContent  = ts;
    if (DOM.soilTimestamp) DOM.soilTimestamp.textContent = ts;
}

// ============================================================
// RE-EVALUATE STATUS (dipanggil saat setpoint berubah)
// ============================================================
function refreshSensorStatuses() {
    const s = AppState.sensor || {};
    if (s.temperature    !== undefined ||
        s.humidity       !== undefined ||
        s.lux            !== undefined ||
        s.soil_moisture  !== undefined) {
        updateSensorUI(s);
    }
}

// ============================================================
// ACTUATOR UI (Dashboard Cards)
// ============================================================
function updateActuatorUI(data) {
    updateQuickStatus();

    if (data.misting !== undefined) {
        const mistingElement = document.getElementById('mistingValue');
        const mistingStatusElement = document.getElementById('mistingStatus');
        if (mistingElement && mistingStatusElement) {
            const on = data.misting > 0;
            const mode = AppState.system.mode || 'AUTO';

            mistingStatusElement.textContent = on ? 'ON' : 'OFF';
            mistingStatusElement.className = `badge ${on ? 'badge-on' : 'badge-off'}`;

            let percentValue = 0;
            if (mode === 'AUTO' && data.misting_duty !== undefined) {
                percentValue = data.misting_duty;
            } else {
                percentValue = data.misting;
            }
            mistingElement.textContent = on ? 'ON (' + percentValue + '%)' : 'OFF (' + percentValue + '%)';
        }
    }

    if (data.water_pump !== undefined) {
        const pumpElement = document.getElementById('pumpValue');
        const pumpStatusElement = document.getElementById('pumpStatus');
        if (pumpElement && pumpStatusElement) {
            const on = data.water_pump === 1 || data.water_pump === true;
            pumpElement.textContent = on ? 'ON' : 'OFF';
            pumpStatusElement.textContent = on ? 'ON' : 'OFF';
            pumpStatusElement.className = `badge ${on ? 'badge-on' : 'badge-off'}`;
        }
    }

    if (data.fan !== undefined) {
        const fanElement = document.getElementById('fanValue');
        if (fanElement) fanElement.textContent = data.fan + '%';
    }
    if (data.led !== undefined) {
        const ledElement = document.getElementById('ledValue');
        if (ledElement) ledElement.textContent = data.led + '%';
    }
}

function updateSystemUI(data) {
    if (data.mode) {
        DOM.modeBadge.textContent = data.mode;
        DOM.modeBadge.className = `text-xs px-2 py-1 rounded-full font-medium ${data.mode === 'AUTO' ? 'badge-auto' : 'badge-manual'}`;
    }
    updateQuickStatus();
}

// ============================================================
// QUICK STATUS (System Status Panel)
// ============================================================
function updateQuickStatus() {
    if (!DOM.quickStatus) return;
    const { system, actuator, sensor } = AppState;
    const mode = system.mode || 'AUTO';

    const relayOn = actuator.misting > 0;

    let mistingPercent = 0;
    if (mode === 'AUTO' && actuator.misting_duty !== undefined) {
        mistingPercent = actuator.misting_duty;
    } else {
        mistingPercent = actuator.misting;
    }

    const mistingLabel = relayOn
        ? `ON (${mistingPercent.toFixed(0)}%)`
        : `OFF (${mistingPercent.toFixed(0)}%)`;

    DOM.quickStatus.innerHTML = `
        <div class="flex justify-between"><span>Mode</span><span class="font-semibold">${mode}</span></div>
        <div class="flex justify-between"><span>Fan</span><span class="font-semibold">${actuator.fan || 0}%</span></div>
        <div class="flex justify-between"><span>LED</span><span class="font-semibold">${actuator.led || 0}%</span></div>
        <div class="flex justify-between">
            <span>Misting</span>
            <span class="font-semibold">${mistingLabel}</span>
        </div>
        <div class="flex justify-between"><span>Pump</span><span class="font-semibold">${actuator.water_pump ? 'ON' : 'OFF'}</span></div>
        <div class="flex justify-between"><span>Temp</span><span class="font-semibold">${sensor.temperature?.toFixed(1) || '--'}°C</span></div>
        <div class="flex justify-between"><span>Hum</span><span class="font-semibold">${sensor.humidity?.toFixed(1) || '--'}%</span></div>
        <div class="flex justify-between"><span>Soil</span><span class="font-semibold">${sensor.soil_moisture?.toFixed(1) || '--'}%</span></div>
    `;
}

function updateLastSeen() {
    if (!DOM.lastUpdateText) return;
    if (AppState.lastUpdate) {
        const diff = Math.floor((Date.now() - AppState.lastUpdate) / 1000);
        DOM.lastUpdateText.textContent = diff < 60 ? `${diff}s ago` : `${Math.floor(diff/60)}m ago`;
    } else {
        DOM.lastUpdateText.textContent = '-';
    }
}

function updateConnectionUI() {
    // status sudah di-update melalui lastUpdateText
}

// ============================================================
// INIT
// ============================================================
document.addEventListener('DOMContentLoaded', () => {
    initChart();
    const now = new Date();
    const from = new Date(now);
    from.setDate(from.getDate() - 7);
    if (DOM.historyFrom) DOM.historyFrom.value = from.toISOString().split('T')[0];
    if (DOM.historyTo)   DOM.historyTo.value   = now.toISOString().split('T')[0];
});

// Expose agar bisa dipanggil dari socket.js saat systemStatus berubah
window.refreshSensorStatuses = refreshSensorStatuses;