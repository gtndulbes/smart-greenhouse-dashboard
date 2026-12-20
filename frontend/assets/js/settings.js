// ============================================================
// SETTINGS PAGE
// ============================================================

const SETPOINT_DEFAULT = {
    temp_min: 15.0,
    temp_max: 35.0,
    soil_on: 55.0,
    soil_off: 65.0,
};

const setpointEls = {
    form:     document.getElementById('setpointForm'),
    tempMin:  document.getElementById('setTempMin'),
    tempMax:  document.getElementById('setTempMax'),
    soilOn:   document.getElementById('setSoilOn'),
    soilOff:  document.getElementById('setSoilOff'),
    msg:      document.getElementById('setpointMsg'),
    resetBtn: document.getElementById('setpointResetBtn'),
};

// ============================================================
// UPDATE SYSTEM INFO
// ============================================================
function updateSettingsUI() {
    if (!DOM.setMode) return;

    const sys = AppState.system || {};

    DOM.setMode.textContent       = sys.mode || 'AUTO';
    DOM.setBroker.textContent     = 'EMQX Cloud (TLS 8883)';
    DOM.setClient.textContent     = 'ESP32C3_GH_001';
    DOM.setLastUpdate.textContent = AppState.lastUpdate
        ? new Date(AppState.lastUpdate).toLocaleString()
        : '-';
    DOM.setClients.textContent    = AppState.clients || 0;

    // Populate setpoint inputs dari status sistem
    // Hanya isi jika user belum mengedit (input tidak focused)
    const active = document.activeElement;

    if (setpointEls.tempMin && active !== setpointEls.tempMin && sys.temp_min !== undefined) {
        setpointEls.tempMin.value = sys.temp_min;
    }
    if (setpointEls.tempMax && active !== setpointEls.tempMax && sys.temp_max !== undefined) {
        setpointEls.tempMax.value = sys.temp_max;
    }
    if (setpointEls.soilOn && active !== setpointEls.soilOn && sys.soil_on !== undefined) {
        setpointEls.soilOn.value = sys.soil_on;
    }
    if (setpointEls.soilOff && active !== setpointEls.soilOff && sys.soil_off !== undefined) {
        setpointEls.soilOff.value = sys.soil_off;
    }
}

// ============================================================
// SHOW MESSAGE
// ============================================================
function setpointMsgShow(text, type) {
    if (!setpointEls.msg) return;
    setpointEls.msg.textContent = text;
    setpointEls.msg.className = 'text-xs self-center ' + (
        type === 'error' ? 'text-red-600' :
        type === 'ok'    ? 'text-emerald-600' :
                           'text-slate-500'
    );
}

// ============================================================
// VALIDATE SETPOINT
// ============================================================
function validateSetpoint(sp) {
    const errors = [];

    if (!isFinite(sp.temp_min)) errors.push('Suhu min tidak valid');
    if (!isFinite(sp.temp_max)) errors.push('Suhu max tidak valid');
    if (!isFinite(sp.soil_on))  errors.push('Soil ON tidak valid');
    if (!isFinite(sp.soil_off)) errors.push('Soil OFF tidak valid');

    if (errors.length) return errors;

    if (sp.temp_min < 5 || sp.temp_min > 40)
        errors.push('Suhu min harus 5–40 °C');
    if (sp.temp_max < 10 || sp.temp_max > 50)
        errors.push('Suhu max harus 10–50 °C');
    if (sp.temp_min >= sp.temp_max)
        errors.push('Suhu min harus < suhu max');

    if (sp.soil_on < 10 || sp.soil_on > 90)
        errors.push('Soil ON harus 10–90 %');
    if (sp.soil_off < 15 || sp.soil_off > 95)
        errors.push('Soil OFF harus 15–95 %');
    if (sp.soil_on >= sp.soil_off)
        errors.push('Soil ON harus < Soil OFF');

    return errors;
}

// ============================================================
// SAVE SETPOINT
// ============================================================
async function saveSetpoint(e) {
    if (e) e.preventDefault();

    const sp = {
        temp_min: parseFloat(setpointEls.tempMin?.value),
        temp_max: parseFloat(setpointEls.tempMax?.value),
        soil_on:  parseFloat(setpointEls.soilOn?.value),
        soil_off: parseFloat(setpointEls.soilOff?.value),
    };

    const errors = validateSetpoint(sp);
    if (errors.length) {
        setpointMsgShow('❌ ' + errors[0], 'error');
        return;
    }

    setpointMsgShow('⏳ Menyimpan...', 'info');

    try {
        const res = await fetch('/api/control/setpoint', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(sp),
        });

        if (!res.ok) {
            let msg = 'HTTP ' + res.status;
            try {
                const data = await res.json();
                if (data && data.error) msg = data.error;
            } catch (_) {}
            throw new Error(msg);
        }

        setpointMsgShow('✅ Setpoint tersimpan, menunggu konfirmasi ESP32...', 'ok');

        // ESP32 akan publish system status baru setelah setpoint diterima.
        // Update UI langsung untuk responsivitas:
        if (AppState.system) {
            Object.assign(AppState.system, sp);
        }
        updateSettingsUI();

    } catch (err) {
        setpointMsgShow('❌ Gagal: ' + err.message, 'error');
    }
}

// ============================================================
// RESET TO DEFAULT (hanya isi form, belum kirim)
// ============================================================
function resetSetpointForm() {
    if (!setpointEls.form) return;

    const sys = AppState.system || {};
    const useSys = (sys.temp_min !== undefined);

    setpointEls.tempMin.value = useSys ? sys.temp_min : SETPOINT_DEFAULT.temp_min;
    setpointEls.tempMax.value = useSys ? sys.temp_max : SETPOINT_DEFAULT.temp_max;
    setpointEls.soilOn.value  = useSys ? sys.soil_on  : SETPOINT_DEFAULT.soil_on;
    setpointEls.soilOff.value = useSys ? sys.soil_off : SETPOINT_DEFAULT.soil_off;

    setpointMsgShow('Form di-reset. Klik Simpan untuk menerapkan.', 'info');
}

// ============================================================
// INIT
// ============================================================
document.addEventListener('DOMContentLoaded', () => {
    updateSettingsUI();

    if (setpointEls.form) {
        setpointEls.form.addEventListener('submit', saveSetpoint);
    }
    if (setpointEls.resetBtn) {
        setpointEls.resetBtn.addEventListener('click', resetSetpointForm);
    }
});

// Expose agar bisa dipanggil dari socket handler / app.js
window.updateSettingsUI = updateSettingsUI;