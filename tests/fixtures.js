/**
 * A small fictional home, shaped exactly like the frontend's `hass` object.
 *
 * The card reads four things - `states`, `entities`, `devices`, `areas` - so
 * that is all this builds. Every id, name and room here is invented; the
 * harness never needs a real Home Assistant.
 *
 * The battery levels are chosen to land on every band and every edge case:
 * a flat cell, a few low ones, a charging tablet, an offline sensor, a device
 * with no area, and a house battery that should not be counted at all.
 */
(function () {
  'use strict';

  const AREAS = {
    living_room: 'Living Room',
    kitchen: 'Kitchen',
    bedroom: 'Bedroom',
    hallway: 'Hallway',
    garden: 'Garden',
    garage: 'Garage',
  };

  /* name, area, %, platform, extras */
  const DEVICES = [
    ['Front Door Sensor', 'hallway', 4, 'zha'],
    ['Garden Soil Probe', 'garden', 7, 'mqtt', { batteryState: 'low' }],
    ['Leak Detector', 'kitchen', 11, 'zha'],
    ['Bedroom Motion', 'bedroom', 14, 'zha'],
    ['Garage Remote', 'garage', 18, 'zha'],
    ['Patio Thermometer', 'garden', 22, 'zha', { voltage: 2.7 }],
    ['Living Room Motion', 'living_room', 41, 'zha'],
    ['Kitchen Thermometer', 'kitchen', 56, 'zha'],
    ['Window Sensor', 'bedroom', 68, 'zha'],
    ['Smoke Alarm', 'hallway', 83, 'zha'],
    ['Rain Gauge', 'garden', 100, 'mqtt', { batteryState: 'high' }],
    ['Garden Valve', 'garden', 100, 'zha'],
    ['Cellar Hygrometer', null, 92, 'zha'],
    ['Shed Door Sensor', 'garden', 'unavailable', 'zha'],
    ['Old Button', 'living_room', 'unknown', 'zha'],
  ];

  /* name, area, %, plugged, screen on, brightness 0-255, page, stay-on */
  const TABLETS = [
    ['Hallway Tablet', 'hallway', 29, true, true, 77, 'https://home.example/dashboard/hall?kiosk', true],
    ['Kitchen Tablet', 'kitchen', 62, false, false, 255, 'https://home.example/dashboard/kitchen', false],
    ['Bedside Tablet', 'bedroom', 88, false, true, 26, 'https://home.example/dashboard/camera', false],
  ];

  const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

  function build() {
    const states = {};
    const entities = {};
    const devices = {};
    const areas = {};

    for (const id in AREAS) {
      areas[id] = { area_id: id, name: AREAS[id], icon: null, floor_id: null };
    }

    const add = (eid, deviceId, platform, state, attributes, translationKey) => {
      states[eid] = { entity_id: eid, state: String(state), attributes: attributes || {} };
      entities[eid] = {
        entity_id: eid,
        device_id: deviceId,
        area_id: null,
        platform: platform,
        translation_key: translationKey || null,
        entity_category: 'diagnostic',
      };
    };

    DEVICES.forEach(function (row, i) {
      const name = row[0];
      const areaId = row[1];
      const level = row[2];
      const platform = row[3];
      const extra = row[4] || {};
      const did = 'dev_' + i;
      devices[did] = { id: did, name: name, name_by_user: null, area_id: areaId, manufacturer: 'Acme', model: 'S1' };
      const base = 'sensor.' + slug(name);
      add(base + '_battery', did, platform, level, {
        device_class: 'battery',
        unit_of_measurement: '%',
        friendly_name: name + ' Battery',
      });
      if (extra.batteryState) {
        // Zigbee2MQTT reports high/medium/low here. It is a level word, not a
        // charging state, and the card must not read it as one.
        add(base + '_battery_state', did, platform, extra.batteryState, { friendly_name: name + ' Battery State' });
      }
      if (extra.voltage) {
        add(base + '_battery_voltage', did, platform, extra.voltage, {
          device_class: 'voltage',
          unit_of_measurement: 'V',
          friendly_name: name + ' Battery Voltage',
        });
      }
    });

    TABLETS.forEach(function (row, i) {
      const name = row[0];
      const areaId = row[1];
      const level = row[2];
      const plugged = row[3];
      const screenOn = row[4];
      const brightness = row[5];
      const page = row[6];
      const stayOn = row[7];
      const did = 'tab_' + i;
      devices[did] = { id: did, name: name, name_by_user: null, area_id: areaId, manufacturer: 'Acme', model: 'Tab 10' };
      const base = slug(name);
      add('sensor.' + base + '_battery', did, 'fully_kiosk', level, {
        device_class: 'battery',
        unit_of_measurement: '%',
        friendly_name: name + ' Battery',
      });
      add('binary_sensor.' + base + '_plugged_in', did, 'fully_kiosk', plugged ? 'on' : 'off', {
        device_class: 'plug',
        friendly_name: name + ' Plugged In',
      });
      add('switch.' + base + '_screen', did, 'fully_kiosk', screenOn ? 'on' : 'off',
        { friendly_name: name + ' Screen' }, 'screen_on');
      add('number.' + base + '_screen_brightness', did, 'fully_kiosk', brightness,
        { friendly_name: name + ' Screen Brightness' }, 'screen_brightness');
      add('sensor.' + base + '_current_page', did, 'fully_kiosk', page,
        { friendly_name: name + ' Current Page' }, 'current_page');

      const helper = 'input_boolean.' + base + '_stay_on';
      states[helper] = { entity_id: helper, state: stayOn ? 'on' : 'off', attributes: { friendly_name: name + ' Stay On' } };
      entities[helper] = { entity_id: helper, device_id: null, area_id: areaId, platform: 'input_boolean' };
    });

    // A stationary house battery: percentage and device class, but no device
    // registry entry. The demo config excludes it by pattern.
    states['sensor.house_storage_level'] = {
      entity_id: 'sensor.house_storage_level',
      state: '54',
      attributes: { device_class: 'battery', unit_of_measurement: '%', friendly_name: 'House Storage Level' },
    };
    entities['sensor.house_storage_level'] = {
      entity_id: 'sensor.house_storage_level',
      device_id: null,
      platform: 'template',
    };

    // A phone, so `exclude_platforms` has something to demonstrate.
    devices.dev_phone = { id: 'dev_phone', name: 'My Phone', name_by_user: null, area_id: null };
    add('sensor.my_phone_battery_level', 'dev_phone', 'mobile_app', 46, {
      device_class: 'battery',
      unit_of_measurement: '%',
      friendly_name: 'My Phone Battery Level',
    });
    add('sensor.my_phone_battery_state', 'dev_phone', 'mobile_app', 'charging', {
      friendly_name: 'My Phone Battery State',
    });

    return { states: states, entities: entities, devices: devices, areas: areas };
  }

  window.BM_FIXTURE = build();

  /** The card config the harness and the screenshots use. */
  window.BM_CONFIG = {
    type: 'custom:battery-monitor-card',
    exclude: ['^sensor\\.house_storage_level$'],
    exclude_platforms: ['mobile_app'],
    tablets: {
      overrides: [
        { match: 'Hallway Tablet', stay_on: 'input_boolean.hallway_tablet_stay_on' },
        { match: 'Kitchen Tablet', stay_on: 'input_boolean.kitchen_tablet_stay_on' },
        { match: 'Bedside Tablet', stay_on: 'input_boolean.bedside_tablet_stay_on' },
      ],
    },
  };
})();
