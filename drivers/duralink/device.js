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
      150,
    );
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
      await new Promise((resolve, reject) => {
        const socket = net.createConnection({ host, port });
        let settled = false;

        const finish = (error) => {
          if (settled) return;
          settled = true;
          socket.destroy();
          if (error) reject(error); else resolve();
        };

        socket.setTimeout(timeoutMs);
        socket.once('connect', () => {
          socket.write(payload, 'ascii', (error) => {
            if (error) return finish(error);
            // Give the gateway time to flush the payload to the serial line
            // before closing; closing immediately can truncate longer
            // commands (e.g. PCrrrgggbbb) at 9600 baud.
            setTimeout(() => socket.end(), 300);
          });
        });
        socket.once('close', (hadError) => {
          if (!hadError) finish();
        });
        socket.once('timeout', () => finish(new Error(`TCP timeout after ${timeoutMs} ms`)));
        socket.once('error', finish);
      });
    } catch (error) {
      this.error(`Failed to send "${command}" to ${host}:${port}: ${error.message}`);
      await this.setUnavailable(error.message).catch(() => {});
      throw error;
    }

    this.log(`Sent command: ${command}`);
    await this.setAvailable().catch(() => {});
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
