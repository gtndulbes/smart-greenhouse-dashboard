// ============================================================
// HISTORY PAGE
// Tabel 13 kolom:
// Time, Temp, Hum, Lux, Soil, Fan, LED, Mist, Mist Cnt, Mist ON,
// Pump, Pump Cnt, Pump ON
// ============================================================

const HISTORY_COLS = 13;

// ============================================================
// HELPER: format timestamp ke WIB
// - Jika sudah string "YYYY-MM-DD HH:mm:ss" (dari Apps Script) -> tampil apa adanya + WIB
// - Jika ISO/T/Z -> konversi ke WIB (UTC+7) secara deterministik
// ============================================================
function formatHistoryTimestamp(raw) {
    if (!raw) return '-';
    const str = String(raw).trim();

    // Sudah format WIB dari Apps Script
    const plain = str.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/);
    if (plain) {
        return `${plain[1]} ${plain[2]} WIB`;
    }

    const d = new Date(str);
    if (isNaN(d.getTime())) return str;

    // Manual UTC+7 agar tidak tergantung timezone browser
    const wib = new Date(d.getTime() + 7 * 60 * 60 * 1000);
    const pad = n => String(n).padStart(2, '0');
    return (
        `${wib.getUTCFullYear()}-${pad(wib.getUTCMonth() + 1)}-${pad(wib.getUTCDate())} ` +
        `${pad(wib.getUTCHours())}:${pad(wib.getUTCMinutes())}:${pad(wib.getUTCSeconds())} WIB`
    );
}

// ============================================================
// HELPER: format durasi ms -> string ringkas
// ============================================================
function formatDurationMs(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return '0';
    if (n >= 1000) return (n / 1000).toFixed(1) + ' s';
    return Math.round(n) + ' ms';
}

// ============================================================
// HELPER: ambil nilai dengan aman (0 tetap 0, bukan fallback)
// ============================================================
function pick(obj, keys, fallback = '-') {
    for (const k of keys) {
        if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') {
            return obj[k];
        }
    }
    return fallback;
}

// ============================================================
// LOAD HISTORY
// ============================================================
async function loadHistory() {
    const from = DOM.historyFrom?.value;
    const to = DOM.historyTo?.value;
    if (!from || !to) {
        alert('Pilih rentang tanggal');
        return;
    }

    DOM.historyTableBody.innerHTML =
        `<tr><td colspan="${HISTORY_COLS}" class="text-center text-slate-400 py-4">Loading...</td></tr>`;

    try {
        const url = `/api/history?from=${from}&to=${to}`;
        const res = await fetch(url);
        const data = await res.json();

        if (!data.success || !data.data || data.data.length === 0) {
            DOM.historyTableBody.innerHTML =
                `<tr><td colspan="${HISTORY_COLS}" class="text-center text-slate-400 py-4">No data found</td></tr>`;
            return;
        }

        AppState.historyData = data.data;
        renderHistoryTable(data.data);
    } catch (e) {
        console.error(e);
        DOM.historyTableBody.innerHTML =
            `<tr><td colspan="${HISTORY_COLS}" class="text-center text-red-500 py-4">Failed to load history</td></tr>`;
    }
}

// ============================================================
// RENDER TABEL 13 KOLOM
// ============================================================
function renderHistoryTable(data) {
    if (!data || data.length === 0) {
        DOM.historyTableBody.innerHTML =
            `<tr><td colspan="${HISTORY_COLS}" class="text-center text-slate-400 py-4">No data found</td></tr>`;
        return;
    }

    const rows = data.map(row => {
        const tsRaw = pick(row, ['Timestamp', 'timestamp', 'time'], '');
        const tsDisplay = formatHistoryTimestamp(tsRaw);

        const temp = pick(row, ['Temperature', 'temperature', 'temp']);
        const hum  = pick(row, ['Humidity', 'humidity', 'hum']);
        const lux  = pick(row, ['Lux', 'lux']);
        const soil = pick(row, ['Soil_Moisture', 'soil_moisture', 'soil']);
        const fan  = pick(row, ['Fan', 'fan']);
        const led  = pick(row, ['LED', 'led']);

        // Mist state (relay 0/100 atau boolean)
        const mistRaw = pick(row, ['Misting', 'misting'], null);
        let mistDisplay = '-';
        if (mistRaw !== null && mistRaw !== '-') {
            const n = Number(mistRaw);
            mistDisplay = n > 0 ? 'ON' : 'OFF';
        }

        // Mist stats
        const mistCnt = pick(row, ['Misting_Count', 'misting_on_count', 'misting_count'], 0);
        const mistMs  = pick(row, ['Misting_On_Ms', 'misting_on_ms'], 0);

        // Pump state
        const pumpRaw = pick(row, ['Water_Pump', 'water_pump', 'pump'], null);
        let pumpDisplay = '-';
        if (pumpRaw !== null && pumpRaw !== '-') {
            pumpDisplay = Number(pumpRaw) ? 'ON' : 'OFF';
        }

        // Pump stats
        const pumpCnt = pick(row, ['Pump_Count', 'pump_on_count', 'pump_count'], 0);
        const pumpMs  = pick(row, ['Pump_On_Ms', 'pump_on_ms'], 0);

        return `
        <tr class="border-b border-slate-100 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/40">
            <td class="p-2 text-xs whitespace-nowrap">${tsDisplay}</td>
            <td class="p-2">${temp}</td>
            <td class="p-2">${hum}</td>
            <td class="p-2">${lux}</td>
            <td class="p-2">${soil}</td>
            <td class="p-2">${fan}</td>
            <td class="p-2">${led}</td>
            <td class="p-2">${mistDisplay}</td>
            <td class="p-2 text-center">${mistCnt}</td>
            <td class="p-2 text-xs whitespace-nowrap">${formatDurationMs(mistMs)}</td>
            <td class="p-2">${pumpDisplay}</td>
            <td class="p-2 text-center">${pumpCnt}</td>
            <td class="p-2 text-xs whitespace-nowrap">${formatDurationMs(pumpMs)}</td>
        </tr>
        `;
    }).join('');

    DOM.historyTableBody.innerHTML = rows;
}

// ============================================================
// EXPORT PDF (13 kolom, landscape)
// ============================================================
async function exportPDF() {
    if (!AppState.historyData || AppState.historyData.length === 0) {
        alert('Tidak ada data untuk diexport. Load history terlebih dahulu.');
        return;
    }

    try {
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF('landscape', 'mm', 'a4');

        doc.setFontSize(16);
        doc.text('Smart Greenhouse Report', 14, 15);
        doc.setFontSize(9);
        doc.text(`Generated: ${new Date().toLocaleString('id-ID')}`, 14, 22);
        doc.text(
            `Period: ${DOM.historyFrom?.value || '-'} to ${DOM.historyTo?.value || '-'}`,
            14,
            27
        );

        const headers = [
            'Time', 'Temp', 'Hum', 'Lux', 'Soil',
            'Fan', 'LED', 'Mist', 'Mist Cnt', 'Mist ON',
            'Pump', 'Pump Cnt', 'Pump ON'
        ];

        const rows = AppState.historyData.slice(0, 100).map(r => {
            const tsRaw = pick(r, ['Timestamp', 'timestamp', 'time'], '');
            const mistRaw = pick(r, ['Misting', 'misting'], null);
            const pumpRaw = pick(r, ['Water_Pump', 'water_pump', 'pump'], null);

            return [
                formatHistoryTimestamp(tsRaw),
                pick(r, ['Temperature', 'temperature', 'temp']),
                pick(r, ['Humidity', 'humidity', 'hum']),
                pick(r, ['Lux', 'lux']),
                pick(r, ['Soil_Moisture', 'soil_moisture', 'soil']),
                pick(r, ['Fan', 'fan']),
                pick(r, ['LED', 'led']),
                mistRaw === null ? '-' : (Number(mistRaw) > 0 ? 'ON' : 'OFF'),
                pick(r, ['Misting_Count', 'misting_on_count'], 0),
                formatDurationMs(pick(r, ['Misting_On_Ms', 'misting_on_ms'], 0)),
                pumpRaw === null ? '-' : (Number(pumpRaw) ? 'ON' : 'OFF'),
                pick(r, ['Pump_Count', 'pump_on_count'], 0),
                formatDurationMs(pick(r, ['Pump_On_Ms', 'pump_on_ms'], 0))
            ];
        });

        doc.autoTable({
            head: [headers],
            body: rows,
            startY: 32,
            styles: { fontSize: 6.5, cellPadding: 1.5 },
            headStyles: { fillColor: [34, 197, 94], textColor: 255, fontSize: 7 },
            alternateRowStyles: { fillColor: [245, 245, 245] },
            margin: { left: 8, right: 8 }
        });

        doc.save('greenhouse_report.pdf');
    } catch (e) {
        console.error(e);
        alert('Gagal export PDF. Pastikan library jsPDF dan autoTable terload.');
    }
}

// ============================================================
// Event listeners
// ============================================================
DOM.historyLoadBtn?.addEventListener('click', loadHistory);
DOM.historyExportBtn?.addEventListener('click', exportPDF);