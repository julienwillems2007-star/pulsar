// Pulsar - verbinding met de buitenwereld. In de iPhone-app praat dit met Swift,
// in een gewone browser valt het terug op localStorage en (waar het bestaat) Web Bluetooth.
(function () {
  const port = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.pulsar;
  const PRE = 'pulsar:';
  let onEvent = () => {}, dev = null;

  const call = (cmd, args) => port.postMessage(Object.assign({ cmd }, args));
  window.pulsarEvent = e => onEvent(e); // Swift roept dit aan

  const web = {
    async load() {
      const out = {};
      try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith(PRE)) out[k.slice(PRE.length)] = localStorage.getItem(k); } } catch (e) {}
      return out;
    },
    async save(name, text) { try { localStorage.setItem(PRE + name, text); } catch (e) {} },
    async wipe() { try { Object.keys(localStorage).filter(k => k.startsWith(PRE)).forEach(k => localStorage.removeItem(k)); } catch (e) {} },
    async scan() {
      if (!navigator.bluetooth) throw new Error('Deze browser kan geen Bluetooth gebruiken. In de iPhone-app werkt dit wel.');
      let d;
      try { d = await navigator.bluetooth.requestDevice({ filters: [{ services: ['heart_rate'] }], optionalServices: ['battery_service'] }); }
      catch (e) { throw new Error(e.name === 'NotFoundError' ? 'Geen apparaat gekozen.' : 'Bluetooth is hier geblokkeerd. In de iPhone-app werkt dit wel.'); }
      dev = d;
      d.addEventListener('gattserverdisconnected', () => onEvent({ type: 'link', state: 'off', name: d.name }));
      onEvent({ type: 'link', state: 'busy', name: d.name });
      try {
        const g = await d.gatt.connect(), c = await (await g.getPrimaryService('heart_rate')).getCharacteristic('heart_rate_measurement');
        c.addEventListener('characteristicvaluechanged', e => { const bpm = Core.parseHeartRate(e.target.value); if (bpm) onEvent({ type: 'hr', bpm }); });
        await c.startNotifications();
        onEvent({ type: 'link', state: 'on', name: d.name });
        try { const b = await (await g.getPrimaryService('battery_service')).getCharacteristic('battery_level'); onEvent({ type: 'battery', level: (await b.readValue()).getUint8(0) }); } catch (e) {}
      } catch (e) { onEvent({ type: 'link', state: 'off', name: d.name }); throw new Error('Verbinden lukte niet. Draag de band en probeer opnieuw.'); }
    },
    async disconnect() { if (dev && dev.gatt.connected) dev.gatt.disconnect(); }
  };

  window.Bridge = {
    native: !!port,
    listen(fn) { onEvent = fn; },
    load: () => port ? call('load').then(JSON.parse) : web.load(),
    save: (name, text) => port ? call('save', { name, text }) : web.save(name, text),
    wipe: () => port ? call('wipe') : web.wipe(),
    scan: () => port ? call('scan') : web.scan(),
    stopScan: () => port ? call('stopScan') : Promise.resolve(),
    connect: id => call('connect', { id }),
    disconnect: () => port ? call('disconnect') : web.disconnect(),
    // Swift meet ook door met het scherm uit; hier haal je die minuten op
    pending: () => port ? call('pending').then(JSON.parse) : Promise.resolve([]),
    ack: upTo => port ? call('ack', { upTo }) : Promise.resolve(),
    config: c => port ? call('config', c) : Promise.resolve(),
    widget: data => port ? call('widget', { data }) : Promise.resolve(),
    healthSync: days => port ? call('healthSync', { days }).then(JSON.parse) : Promise.reject(new Error('Apple Gezondheid is alleen bereikbaar vanuit de iPhone-app.')),
    share: (name, text) => call('share', { name, text })
  };
})();
