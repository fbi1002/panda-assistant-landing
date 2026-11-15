/**
 * 原生橋接墊片（Capacitor 相容層）。
 *
 * 背景：本次 App 的前端 native-plugins.ts 只依賴 `window.Capacitor` 這個形狀，
 * 而 Android 端沒有（也不需要）整套 Capacitor。這個檔案在頁面任何 React 程式之前載入，
 * 提供同一個介面，所有呼叫都經由 `window.DSHBridge.request(...)` 轉給 MainActivity。
 *
 * 契約：
 *   - 呼叫：DSHBridge.request(id, plugin, method, JSON.stringify(args))
 *   - 回應：Java 呼叫 window.__DSHResolve(id, ok, jsonString)
 *   - 事件：Java 呼叫 window.__DSHEvent(plugin, event, jsonString)
 */
(function () {
  if (window.Capacitor && window.Capacitor.isNativePlatform) {
    return;
  }

  var pending = new Map();
  var listeners = new Map();
  var counter = 0;

  function safeParse(value) {
    if (typeof value !== 'string') return value;
    try {
      return JSON.parse(value);
    } catch (error) {
      return value;
    }
  }

  window.__DSHResolve = function (id, ok, payload) {
    var entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    var data = safeParse(payload);
    if (ok) {
      entry.resolve(data === null ? undefined : data === undefined ? {} : data);
    } else {
      var reason = data && data.reason ? String(data.reason) : 'native_error';
      entry.reject(new Error(reason));
    }
  };

  window.__DSHEvent = function (plugin, event, payload) {
    var data = safeParse(payload);
    var key = plugin + ':' + event;
    var handlers = listeners.get(key);
    if (!handlers) return;
    handlers.slice().forEach(function (handler) {
      try {
        handler(data);
      } catch (error) {
        console.warn('[native-bridge] listener failed', key, error);
      }
    });
  };

  function call(plugin, method, args) {
    if (!window.DSHBridge || typeof window.DSHBridge.request !== 'function') {
      return Promise.reject(new Error('native_bridge_unavailable'));
    }
    var id = 'r' + ++counter;
    return new Promise(function (resolve, reject) {
      pending.set(id, { resolve: resolve, reject: reject });
      try {
        window.DSHBridge.request(id, plugin, method, JSON.stringify(args || {}));
      } catch (error) {
        pending.delete(id);
        reject(error);
      }
    });
  }

  function makePlugin(name) {
    return new Proxy(
      {},
      {
        get: function (_target, method) {
          if (method === 'addListener') {
            return function (event, handler) {
              var key = name + ':' + event;
              var handlers = listeners.get(key) || [];
              handlers.push(handler);
              listeners.set(key, handlers);
              return Promise.resolve({
                remove: function () {
                  var current = listeners.get(key) || [];
                  var index = current.indexOf(handler);
                  if (index >= 0) current.splice(index, 1);
                  return Promise.resolve();
                },
              });
            };
          }
          return function (args) {
            return call(name, String(method), args);
          };
        },
      }
    );
  }

  var plugins = {
    HudOverlay: makePlugin('HudOverlay'),
    CsvExport: makePlugin('CsvExport'),
    LocationTracker: makePlugin('LocationTracker'),
    App: makePlugin('App'),
  };

  window.Capacitor = {
    isNativePlatform: function () {
      return true;
    },
    getPlatform: function () {
      return 'android';
    },
    Plugins: plugins,
    registerPlugin: function (name) {
      if (!plugins[name]) {
        plugins[name] = makePlugin(name);
      }
      return plugins[name];
    },
  };
})();
