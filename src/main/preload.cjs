'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const subscribe = (channel, callback) => {
  if (typeof callback !== 'function') throw new TypeError('Callback required');
  const listener = (_event, data) => callback(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};
contextBridge.exposeInMainWorld('clarune', Object.freeze({
  getState: () => ipcRenderer.invoke('clarune:get-state'),
  act: (type, payload = {}) => ipcRenderer.invoke('clarune:action', { type, payload }),
  layout: bounds => ipcRenderer.send('clarune:layout', bounds),
  onState: callback => subscribe('clarune:state', callback),
  onCommand: callback => subscribe('clarune:command', callback),
}));
