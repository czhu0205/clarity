// This script must be executed before any other YouTube scripts in order to function properly.
// Because of browser's caching mechanism and async behavior, this is not always the case.
// To overcome this issue, it's contents will be minifed and hardcoded into the content script on
// build, forcing browsers to execute it first.
(function () {
  'use strict';

  window.clarityDispatched = false;
  const isMobileInterface = document.location.hostname.startsWith('m.');

  function createProxyHook(path, hookKeys) {
    path = path.split('.');

    function getHandler(nextPath, enableHook) {
      return {
        get: function (target, key) {
          if (key === nextPath[0] && typeof target[key] === 'object' && target[key] !== null && !target[key].isProxy_) {
            nextPath.shift();
            target[key] = new Proxy(target[key], getHandler(nextPath, nextPath.length == 0));
            target[key].isProxy_ = true;
          }
          return target[key];
        },
        set: function (target, key, value) {
          if (enableHook && hookKeys.includes(key)) {
            function hook_() {
              if (window.clarityDispatched) return value.apply(null, arguments);
              else window.addEventListener('clarityReady', value.bind(null, arguments));
            }
            target[key] = hook_;
          }
          else {
            target[key] = value;
          }
          return true;
        }
      };
    }

    return new Proxy({}, getHandler(path, path.length == 1));
  }

  const spf_uris = [
    '/browse_ajax',
    '/related_ajax',
    '/service_ajax',
    '/list_ajax',
    '/guide_ajax',
    '/live_chat/get_live_chat',
  ];

  const fetch_uris = [
    '/youtubei/v1/search',
    '/youtubei/v1/guide',
    '/youtubei/v1/browse',
    '/youtubei/v1/next',
    '/youtubei/v1/player'
  ];

  const hooks = {
    menuOnTap(...args) {
      window.clarityExports.menuOnTap.call(this, ...args);
    },
    menuOnTapMobile(...args) {
      window.clarityExports.menuOnTapMobile.call(this, ...args);
    },
    genericHook(cb) {
      return function (...args) {
        if (window.clarityDispatched) {
          cb.call(this, ...args);
        } else {
          window.addEventListener('clarityReady', () => {
            cb.call(this, ...args);
          });
        }
      };
    },
  };

  function setupPolymer(v) {
    return function (...args) {
      if (!args[0].is) {
        return v(...args);
      }
      switch (args[0].is) {
        case 'ytd-app':
          args[0].loadDesktopData_ = hooks.genericHook(args[0].loadDesktopData_);
          break;
        case 'ytd-guide-renderer':
          args[0].attached = hooks.genericHook(args[0].attached);
          break;
        default:
          break;
      }
      return v(...args);
    };
  }

  function isUrlMatch(url) {
    if (!(url instanceof URL)) url = new URL(url);
    return spf_uris.some(uri => uri === url.pathname) || url.searchParams.has('pbj');
  }

  function onPart(url, next) {
    return function (resp) {
      if (window.clarityDispatched) {
        window.clarityExports.spfFilter(url, resp);
        next(resp);
      } else window.addEventListener('clarityReady', () => {
        window.clarityExports.spfFilter(url, resp);
        next(resp);
      });
    }
  }

  function spfRequest(cb) {
    return function (...args) {
      if (args.length < 2) return cb.apply(null, args);
      let url = new URL(args[0], document.location.origin);
      if (isUrlMatch(url)) {
        args[1].onDone = onPart(url, args[1].onDone);
        args[1].onPartDone = onPart(url, args[1].onPartDone);
      }
      return cb.apply(null, args);
    }
  }

  if (window.writeEmbed || window.ytplayer || window.Polymer) {
    console.error('We may have lost the battle, but not the war');
    return;
  }

  const org_fetch = window.fetch;
  window.fetch = function (resource, init = undefined) {
    if (!(resource instanceof Request) || !fetch_uris.some(u => resource.url.includes(u))) {
      return org_fetch(resource, init);
    }

    return new Promise((resolve, reject) => {
      org_fetch(resource, init = init).then(function (resp) {
        const url = new URL(resource.url);
        resp.json().then(function (jsonResp) {
          if (window.clarityDispatched) {
            window.clarityExports.fetchFilter(url, jsonResp);
            resolve(new Response(JSON.stringify(jsonResp)));
          } else window.addEventListener('clarityReady', () => {
            window.clarityExports.fetchFilter(url, jsonResp);
            resolve(new Response(JSON.stringify(jsonResp)));
          });
        }).catch(reject);
      }).catch(reject);
    });
  }

  if (window.location.pathname.startsWith('/embed/')) {
    const XMLHttpRequestResponse = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'response');
    Object.defineProperty(XMLHttpRequest.prototype, 'response', {
      get: function () {
        if (!fetch_uris.some(u => this.responseURL.includes(u))) {
          return XMLHttpRequestResponse.get.call(this);
        }
        let res = JSON.parse(XMLHttpRequestResponse.get.call(this).replace(')]}\'', ''));
        window.clarityExports.fetchFilter(new URL(this.responseURL), res);
        return JSON.stringify(res);
      },
      configurable: true
    });
  }

  Object.defineProperty(window, 'Polymer', {
    get() {
      return this._polymer;
    },
    set(v) {
      if (v instanceof Function) {
        this._polymer = setupPolymer(v);
      } else {
        this._polymer = v;
      }
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(window, 'writeEmbed', {
    get() {
      return this.writeEmbed_;
    },
    set(v) {
      this.writeEmbed_ = () => {
        if (window.clarityDispatched) v.apply(this);
        else window.addEventListener('clarityReady', v.bind(this));
      };
    },
  });

  Object.defineProperty(window, 'loadInitialData', {
    get() {
      return this.loadInitialData_;
    },
    set(v) {
      this.loadInitialData_ = (a1) => {
        if (window.clarityDispatched) return v(a1);
        else window.addEventListener('clarityReady', v.bind(this, a1));
      }
    },
  });

  window.yt = createProxyHook('player.Application', ['create', 'createAlternate']);

  document.addEventListener('spfready', function (e) {
    try {
      if (!window.spf) return;
      const descriptor = Object.getOwnPropertyDescriptor(window.spf, 'request');
      if (descriptor && !descriptor.configurable) {
        return;
      }

      const success = Reflect.defineProperty(window.spf, 'request', {
        get() {
          return this.request_;
        },
        set(v) {
          this.request_ = spfRequest(v);
        },
        configurable: true
      });
    } catch (err) {
      // Silently fail if hooking fails
    }
  });

  if (isMobileInterface) {
    class ElementHook extends HTMLElement {
      connectedCallback() {
        this.onclick = hooks.menuOnTapMobile;
        this.ondblclick = hooks.menuOnTapMobile;
      }
    }
    class ButtonRendererHook extends ElementHook {
    }
    class MenuServiceItemHook extends ElementHook {
    }
    class MenuNavigationItemHook extends ElementHook {
    }
    class MenuItemHook extends ElementHook {
    }
    customElements.define('ytm-button-renderer', ButtonRendererHook);
    customElements.define('ytm-menu-service-item-renderer', MenuServiceItemHook);
    customElements.define('ytm-menu-navigation-item-renderer', MenuNavigationItemHook);
    customElements.define('ytm-menu-item', MenuItemHook);
  }

  if (!isMobileInterface) {
    let customElementsRegistryDefine = window.customElements.define;
    Object.defineProperty(window.customElements, "define", {
      configurable: true, enumerable: false, value: function (name, constructor) {
        if (name === 'ytd-menu-service-item-renderer' || name === 'yt-list-item-view-model') {
          let origCallback = constructor.prototype.connectedCallback;
          constructor.prototype.connectedCallback = function () {
            this.onclick = hooks.menuOnTap;
            if (origCallback) origCallback.call(this);
          }
        }
        customElementsRegistryDefine.call(window.customElements, name, constructor);
      }
    })
  }
}());
