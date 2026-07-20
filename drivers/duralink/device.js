'use strict';

const Homey = require('homey');
const net = require('net');

/**
 * Spectravision PLP-REM (DuraLink PLP-REM-350) pool light controller.
 *
 * Commands are plain ASCII strings sent over RS-485 (9600 baud, 8N1) through
 * a transparent RS-485-to-TCP gateway. The full command set is documented on
 * page 16 of the manual (docs/PLP-REM_Bedienungsanleitung.pdf).
 *
 * The controller does not offer status-query commands, so all state in Homey
 * is optimistic: it reflects the last command sent, not a confirmed state.
 */
class DuraLinkDevice extends Homey.Device {
  async onInit() {
    this.log('DuraLink device initialized');

    // Devices paired before v1.0.2 lack these capabilities; external
    // integrations (e.g. Unfolded Circle) write light_mode/temperature
    // alongside colors and fail if they are missing.
    for (const capability of ['light_temperature', 'light_mode']) {
      if (!this.hasCapability(capability)) {
        await this.addCapability(capability).catch(this.error);
      }
    }

    // Commands are sent strictly one at a time; most RS-485 gateways only
    // accept a single TCP connection.
    this._queue = Promise.resolve();

    this._hue = this.getCapabilityValue('light_hue') ?? 0;
    this._saturation = this.getCapabilityValue('light_saturation') ?? 1;

    // Last dim level above zero, used to restore brightness when switching
    // on after the slider was dragged to 0 (the controller keeps PD000 and
    // would otherwise stay dark despite PL1).
    const storedDim = this.getCapabilityValue('dim');
    this._lastDim = (typeof storedDim === 'number' && storedDim > 0.01) ? storedDim : 1;

    this.registerCapabilityListener('onoff', async (value) => {
      if (!value) {
        await this.sendCommand('PL0');
        return;
      }
      await this.sendCommand('PL1');
      const dim = this.getCapabilityValue('dim');
      if (typeof dim !== 'number' || dim <= 0.01) {
        await this.sendCommand(`PD${this._pad(Math.round(this._lastDim * 100), 3)}`);
        await this.setCapabilityValue('dim', this._lastDim).catch(() => {});
      }
    });

    // PD sets the output level of all LEDs in percent (000-100) and acts on
    // top of the selected color/program, so it maps 1:1 to Homey's dim.
    // Dim 0 switches the lamps off instead of sending PD000, which the
    // controller would keep as output level across PL1.
    this.registerCapabilityListener('dim', async (value) => {
      const pct = Math.round(value * 100);
      if (pct <= 0) {
        await this.sendCommand('PL0');
        await this.setCapabilityValue('onoff', false).catch(() => {});
        return;
      }
      this._lastDim = value;
      if (this.getCapabilityValue('onoff') === false) {
        await this.sendCommand('PL1');
        await this.setCapabilityValue('onoff', true).catch(() => {});
      }
      await this.sendCommand(`PD${this._pad(pct, 3)}`);
    });

    this.registerMultipleCapabilityListener(
      ['light_hue', 'light_saturation'],
      async (values) => {
        if (typeof values.light_hue === 'number') this._hue = values.light_hue;
        if (typeof values.light_saturation === 'number') this._saturation = values.light_saturation;
        // Brightness is handled separately via PD, so the color is always
        // sent at full value.
        const [r, g, b] = this._hsvToRgb(this._hue, this._saturation, 1);
        await this.setRgb(r, g, b);
      },
      400,
    );

    // 0 = coolest (6500 K), 1 = warmest (2000 K); the controller supports
    // 500 K steps via the PT command.
    this.registerCapabilityListener('light_temperature', async (value) => {
      await this.setColorTemperature(this._temperatureToKelvin(value));
    });

    this.registerCapabilityListener('light_mode', async (mode) => {
      if (mode === 'temperature') {
        const stored = this.getCapabilityValue('light_temperature');
        await this.setColorTemperature(
          this._temperatureToKelvin(typeof stored === 'number' ? stored : 0.5),
        );
        return;
      }
      const [r, g, b] = this._hsvToRgb(this._hue, this._saturation, 1);
      await this.setRgb(r, g, b);
    });
  }

  _temperatureToKelvin(value) {
    const kelvin = 6500 - value * (6500 - 2000);
    return Math.min(6500, Math.max(2000, Math.round(kelvin / 500) * 500));
  }

  async onSettings({ changedKeys }) {
    // Reconnect with the new host/port on the next command.
    if (changedKeys.some((key) => ['host', 'port'].includes(key))) {
      this._destroySocket();
    }
  }

  onDeleted() {
    this._destroySocket();
  }

  onUninit() {
    this._destroySocket();
  }

  /** PSxx - jump to color program 01-14 */
  async setProgram(program) {
    if (!Number.isInteger(program) || program < 1 || program > 14) {
      throw new Error('Program must be between 1 and 14');
    }
    await this.sendCommand(`PS${this._pad(program, 2)}`);
  }

  /** PsU - jump to the next program */
  async programUp() {
    await this.sendCommand('PsU');
  }

  /** PsD - return to the previous program */
  async programDown() {
    await this.sendCommand('PsD');
  }

  /** PsS - execute the lamp auto-sync procedure */
  async autoSync() {
    await this.sendCommand('PsS');
  }

  /** PW1-PW3 - jump to white program 1-3 */
  async setWhite(white) {
    if (![1, 2, 3].includes(white)) throw new Error('White must be 1, 2 or 3');
    await this.sendCommand(`PW${white}`);
  }

  /** PCrrrgggbbb - set RGB output values with leading zeros */
  async setRgb(red, green, blue) {
    for (const value of [red, green, blue]) {
      if (!Number.isInteger(value) || value < 0 || value > 255) {
        throw new Error('RGB values must be integers from 0 to 255');
      }
    }
    await this.sendCommand(`PC${this._pad(red, 3)}${this._pad(green, 3)}${this._pad(blue, 3)}`);
  }

  /** PTxyz - set white color temperature in steps of 500 K (e.g. PT035 = 3500 K) */
  async setColorTemperature(kelvin) {
    if (!Number.isInteger(kelvin) || kelvin < 2000 || kelvin > 6500 || kelvin % 500 !== 0) {
      throw new Error('Color temperature must be 2000-6500 K in steps of 500 K');
    }
    await this.sendCommand(`PT${this._pad(kelvin / 100, 3)}`);
  }

  /** PRAx / PRBx - auxiliary relay A/B: 1 = on, 0 = off, P = pulse */
  async setRelay(relay, state) {
    if (!['A', 'B'].includes(relay)) throw new Error('Unknown relay');
    if (!['0', '1', 'P'].includes(String(state))) throw new Error('Invalid relay state');
    await this.sendCommand(`PR${relay}${state}`);
  }

  /** PRMx - the '12VAC TO LAMPS' on/off relay: 1 = on, 0 = off */
  async setMasterRelay(state) {
    if (!['0', '1'].includes(String(state))) throw new Error('Invalid relay state');
    await this.sendCommand(`PRM${state}`);
  }

  /** Send a raw command from the RS485 command set (flow card / debugging). */
  async sendRaw(command) {
    const trimmed = String(command || '').trim();
    if (!/^P[A-Za-z0-9]{1,14}$/.test(trimmed)) {
      throw new Error(`Not a valid PLP-REM command: "${command}"`);
    }
    await this.sendCommand(trimmed);
  }

  async sendCommand(command) {
    const run = this._queue.then(() => this._transmit(command));
    // Keep the queue alive even if a command fails.
    this._queue = run.catch(() => {});
    return run;
  }

  async _transmit(command) {
    const settings = this.getSettings();
    const host = settings.host;
    const port = Number(settings.port);
    const timeoutMs = Number(settings.timeout_ms || 2500);

    if (!host || !Number.isInteger(port)) {
      throw new Error('Gateway IP address or port is missing');
    }

    const terminators = { none: '', cr: '\r', lf: '\n', crlf: '\r\n' };
    const payload = `${command}${terminators[settings.line_ending] ?? ''}`;

    try {
      try {
        await this._write(host, port, timeoutMs, payload);
      } catch (firstError) {
        // The persistent connection may have gone stale (gateway restart,
        // idle drop). Reconnect once and retry before giving up.
        this._destroySocket();
        await this._write(host, port, timeoutMs, payload);
      }
    } catch (error) {
      this._destroySocket();
      this.error(`Failed to send "${command}" to ${host}:${port}: ${error.message}`);
      throw error;
    }

    // Pause before the next command: the controller separates commands by
    // timing gaps (there is no terminator), and the serial line needs time
    // to drain at 9600 baud.
    await new Promise((resolve) => setTimeout(resolve, 250));

    this.log(`Sent command: ${command}`);
    await this.setAvailable().catch(() => {});
  }

  async _write(host, port, timeoutMs, payload) {
    const socket = await this._getSocket(host, port, timeoutMs);
    await new Promise((resolve, reject) => {
      socket.write(payload, 'ascii', (error) => {
        if (error) reject(error); else resolve();
      });
    });
  }

  /**
   * Returns an open, reused TCP connection to the gateway. Most RS-485
   * gateways behave much better with one long-lived client than with a
   * connect/close cycle per command.
   */
  async _getSocket(host, port, timeoutMs) {
    const key = `${host}:${port}`;
    if (this._socket && !this._socket.destroyed && this._socketKey === key) {
      return this._socket;
    }
    this._destroySocket();

    const socket = new net.Socket();
    this._socket = socket;
    this._socketKey = key;

    socket.setKeepAlive(true, 5000);
    socket.setNoDelay(true);
    // Close connections that were idle for a while: WLAN gateways drop
    // long-lived connections silently, and a write into such a half-dead
    // socket does not error - the command just vanishes. A fresh connect
    // after idle periods is cheap and reliable; only bursts reuse the
    // connection (which is what the gateway needs to stay stable).
    socket.setTimeout(30000);
    socket.on('timeout', () => socket.destroy());
    // Ignore whatever the gateway echoes back; the PLP-REM has no replies.
    socket.on('data', () => {});
    socket.on('error', (error) => {
      this.error(`Gateway connection error: ${error.message}`);
      if (this._socket === socket) this._socket = null;
      socket.destroy();
    });
    socket.on('close', () => {
      if (this._socket === socket) this._socket = null;
    });

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error(`Connection timeout after ${timeoutMs} ms`));
      }, timeoutMs);
      socket.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      socket.connect(port, host, () => {
        clearTimeout(timer);
        resolve();
      });
    });

    return socket;
  }

  _destroySocket() {
    if (this._socket) {
      this._socket.destroy();
      this._socket = null;
    }
    this._socketKey = null;
  }

  _pad(value, length) {
    return String(value).padStart(length, '0');
  }

  _hsvToRgb(h, s, v) {
    const i = Math.floor(h * 6);
    const f = h * 6 - i;
    const p = v * (1 - s);
    const q = v * (1 - f * s);
    const t = v * (1 - (1 - f) * s);
    let r; let g; let b;
    switch (i % 6) {
      case 0: [r, g, b] = [v, t, p]; break;
      case 1: [r, g, b] = [q, v, p]; break;
      case 2: [r, g, b] = [p, v, t]; break;
      case 3: [r, g, b] = [p, q, v]; break;
      case 4: [r, g, b] = [t, p, v]; break;
      default: [r, g, b] = [v, p, q]; break;
    }
    return [r, g, b].map((n) => Math.max(0, Math.min(255, Math.round(n * 255))));
  }
}

module.exports = DuraLinkDevice;
