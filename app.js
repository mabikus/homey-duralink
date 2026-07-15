'use strict';

const Homey = require('homey');

class DuraLinkApp extends Homey.App {
  async onInit() {
    this.log('DuraLink app initialized');

    const flow = this.homey.flow;

    flow.getActionCard('set_program')
      .registerRunListener(async (args) => args.device.setProgram(Number(args.program)));

    flow.getActionCard('program_up')
      .registerRunListener(async (args) => args.device.programUp());

    flow.getActionCard('program_down')
      .registerRunListener(async (args) => args.device.programDown());

    flow.getActionCard('set_rgb')
      .registerRunListener(async (args) => args.device.setRgb(
        Number(args.red), Number(args.green), Number(args.blue),
      ));

    flow.getActionCard('set_white')
      .registerRunListener(async (args) => args.device.setWhite(Number(args.white)));

    flow.getActionCard('set_color_temp')
      .registerRunListener(async (args) => args.device.setColorTemperature(Number(args.kelvin)));

    flow.getActionCard('auto_sync')
      .registerRunListener(async (args) => args.device.autoSync());

    flow.getActionCard('relay_a')
      .registerRunListener(async (args) => args.device.setRelay('A', args.state));

    flow.getActionCard('relay_b')
      .registerRunListener(async (args) => args.device.setRelay('B', args.state));

    flow.getActionCard('relay_master')
      .registerRunListener(async (args) => args.device.setMasterRelay(args.state));

    flow.getActionCard('send_command')
      .registerRunListener(async (args) => args.device.sendRaw(args.command));
  }
}

module.exports = DuraLinkApp;
