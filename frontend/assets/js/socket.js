// ============================================================
// SOCKET.IO (Multi-User Real-time Sync)
// ============================================================

const socket = io();

// ============================================================
// HELPER: panggil fungsi UI dengan aman
// ============================================================
function safeCall(fnName, ...args) {
    if (typeof window[fnName] === 'function') {
        try {
            window[fnName](...args);
        } catch (err) {
            console.warn(`[Socket] Error in ${fnName}:`, err);
        }
    }
}

// ============================================================
// EVENT: CONNECT
// ============================================================
socket.on('connect', () => {
    console.log('✅ [Socket] Connected');
    safeCall('updateConnectionUI');
});

// ============================================================
// EVENT: SENSOR DATA
// ============================================================
socket.on('sensorData', (data) => {
    console.log('[Socket] 📊 Sensor data received:', data);

    if (!data || typeof data !== 'object') return;

    if (!AppState.sensor) AppState.sensor = {};
    Object.assign(AppState.sensor, data);
    AppState.lastUpdate = Date.now();

    safeCall('updateSensorUI', data);
    safeCall('updateChart', data);
    safeCall('updateLastSeen');

    // Catatan: settings tidak bergantung pada sensor,
    // jadi updateSettingsUI() tidak dipanggil di sini.
});

// ============================================================
// EVENT: ACTUATOR DATA (PENTING UNTUK MISTING & PUMP)
// ============================================================
socket.on('actuatorData', (data) => {
    console.log('[Socket] ⚙️ Actuator data received:', data);

    if (!data || typeof data !== 'object') {
        console.warn('[Socket] Invalid actuator data:', data);
        return;
    }

    if (!AppState.actuator) AppState.actuator = {};
    Object.assign(AppState.actuator, data);

    // Update UI di semua halaman
    safeCall('updateActuatorUI', data);
    safeCall('updateControlUI', data);
    safeCall('updateSettingsUI');
});

// ============================================================
// EVENT: SYSTEM STATUS
// Termasuk setpoint runtime: temp_min, temp_max,
// soil_on, soil_off -> dipakai updateSettingsUI() untuk
// mengisi form setpoint di halaman Settings, dan
// refreshSensorStatuses() untuk re-evaluasi badge status
// di Dashboard agar langsung mengikuti setpoint baru.
// ============================================================
socket.on('systemStatus', (data) => {
    console.log('[Socket] 🖥️ System status received:', data);

    if (!data || typeof data !== 'object') return;

    if (!AppState.system) AppState.system = {};
    Object.assign(AppState.system, data);

    safeCall('updateSystemUI', data);
    safeCall('updateControlModeUI', data);
    safeCall('updateSettingsUI');       // populate form setpoint
    safeCall('refreshSensorStatuses');  // re-evaluasi badge status
});

// ============================================================
// EVENT: MQTT STATUS
// ============================================================
socket.on('mqttStatus', (data) => {
    console.log('[Socket] 🔌 MQTT status:', data);
    if (!data) return;

    AppState.mqttConnected = !!data.connected;
    safeCall('updateConnectionUI');
});

// ============================================================
// EVENT: ALERT
// ============================================================
socket.on('alert', (data) => {
    console.log('[Socket] 🔔 Alert received:', data);
    if (!data) return;

    safeCall('addAlert', data.level || 'INFO', data.message || '');
});

// ============================================================
// EVENT: ALERTS HISTORY
// ============================================================
socket.on('alerts', (alerts) => {
    console.log('[Socket] 📋 Alerts history:', alerts?.length || 0);
    AppState.alerts = alerts || [];
    safeCall('renderAlerts');
});

// ============================================================
// EVENT: CLIENTS COUNT
// ============================================================
socket.on('clients', (count) => {
    console.log('[Socket] 👥 Clients connected:', count);
    AppState.clients = count || 0;

    if (DOM.sidebarClientCount) {
        DOM.sidebarClientCount.textContent = `${count || 0} clients`;
    }
    if (DOM.setClients) {
        DOM.setClients.textContent = count || 0;
    }
});

// ============================================================
// EVENT: DISCONNECT
// ============================================================
socket.on('disconnect', () => {
    console.warn('⚠️ [Socket] Disconnected');
    AppState.esp32Online = false;
    safeCall('updateConnectionUI');
});

// ============================================================
// PERIODIC CHECKS
// ============================================================

// --- ESP32 Online Status (setiap 10 detik) ---
setInterval(() => {
    const now = Date.now();
    const last = AppState.lastUpdate || 0;
    AppState.esp32Online = (now - last) < 30000;
    safeCall('updateConnectionUI');
}, 10000);

// --- Last Seen Update (setiap 5 detik) ---
setInterval(() => {
    safeCall('updateLastSeen');
}, 5000);

// ============================================================
// EXPOSE
// ============================================================
console.log('✅ [Socket] Socket.IO client ready');