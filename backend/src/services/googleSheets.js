const axios = require('axios');
const { log } = require('../utils/logger');

class GoogleSheetsService {
    constructor() {
        this.url = process.env.GOOGLE_APPS_SCRIPT_URL;
        // Catatan: interval 15 detik sekarang dikontrol oleh mqttHandlers.js.
        // Di sini hanya lock agar tidak ada request overlap.
        this.isLogging = false;
    }

    async logData(data) {
        if (!this.url) {
            log('WARN', 'GOOGLE_APPS_SCRIPT_URL tidak diset, logging dilewati');
            return false;
        }

        if (this.isLogging) {
            log('DEBUG', 'Logging sedang berjalan, lewati');
            return false;
        }

        this.isLogging = true;
        try {
            const timestamp = data.timestamp || new Date().toISOString();

            const params = new URLSearchParams();
            params.append('timestamp', timestamp);

            // Sensor
            params.append('temp', data.temperature !== undefined ? Number(data.temperature).toFixed(1) : '');
            params.append('hum',  data.humidity    !== undefined ? Number(data.humidity).toFixed(1)    : '');
            params.append('lux',  data.lux         !== undefined ? Number(data.lux).toFixed(0)         : '');
            params.append('soil', data.soil_moisture !== undefined ? Number(data.soil_moisture).toFixed(1) : '');

            // Aktuator (state saat snapshot)
            params.append('fan',     data.fan        ?? 0);
            params.append('led',     data.led        ?? 0);
            params.append('misting', data.misting    ?? 0);
            params.append('pump',    data.water_pump ?? 0);

            // Mode
            params.append('mode', data.mode || 'AUTO');

            // Statistik window aktuator (Opsi B)
            params.append('misting_on_count', data.misting_on_count ?? 0);
            params.append('misting_on_ms',    data.misting_on_ms    ?? 0);
            params.append('pump_on_count',    data.pump_on_count    ?? 0);
            params.append('pump_on_ms',       data.pump_on_ms       ?? 0);

            log('DEBUG', `Mengirim ke Google Sheets: ${params.toString()}`);

            const response = await axios.post(this.url, params.toString(), {
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                timeout: 10000
            });

            if (response.status === 200) {
                log('INFO',
                    `Data terkirim ke Spreadsheet | ` +
                    `pump_cnt=${data.pump_on_count ?? 0}, pump_ms=${data.pump_on_ms ?? 0}, ` +
                    `mist_cnt=${data.misting_on_count ?? 0}, mist_ms=${data.misting_on_ms ?? 0}`);
                return true;
            }

            log('WARN', `Google Sheets response status: ${response.status}`);
            return false;
        } catch (error) {
            log('ERROR', 'Gagal mengirim ke Google Sheets', {
                message: error.message,
                code: error.code
            });
            return false;
        } finally {
            this.isLogging = false;
        }
    }

    async getHistory(from, to) {
        if (!this.url) {
            throw new Error('GOOGLE_APPS_SCRIPT_URL tidak diset');
        }
        try {
            const response = await axios.get(this.url, {
                params: { from, to, action: 'getData' },
                timeout: 10000
            });
            if (Array.isArray(response.data)) {
                return response.data;
            }
            log('ERROR', 'Google Sheets tidak mengembalikan array', { data: response.data });
            return [];
        } catch (error) {
            log('ERROR', 'Gagal mengambil histori dari Google Sheets', {
                message: error.message
            });
            return [];
        }
    }
}

module.exports = new GoogleSheetsService();