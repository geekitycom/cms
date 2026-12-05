(function () {
  var dialog = document.getElementById('interact-dialog');
  if (!dialog) return;

  var postUrl = dialog.dataset.uri;
  var form = dialog.querySelector('.interact-form');
  var input = dialog.querySelector('#interact-server');
  var error = dialog.querySelector('#interact-error');
  var title = dialog.querySelector('#interact-dialog-title');
  var submit = form.querySelector('button[type="submit"]');

  var STORAGE_KEY = 'geekity:interact-server';
  var REMOTE_INTERACTION_REL = 'http://ostatus.org/schema/1.0/subscribe';
  var LOOKUP_TIMEOUT = 4000;
  var HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+(?::\d{1,5})?$/;
  var TITLES = {
    like: 'Like this post',
    boost: 'Boost this post',
    reply: 'Reply to this post',
  };

  var invokers = 'command' in HTMLButtonElement.prototype;

  form.hidden = false;
  input.value = remembered();

  var buttons = document.querySelectorAll('[data-interact]');
  for (var index = 0; index < buttons.length; index += 1) {
    buttons[index].addEventListener('click', open);
  }

  if (!invokers) {
    dialog.querySelector('.interact-close').addEventListener('click', function () {
      dialog.close();
    });
  }

  // Back from the visitor's server, the page may come out of the back-forward
  // cache with the button still switched off.
  window.addEventListener('pageshow', function () {
    submit.disabled = false;
  });

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var raw = input.value.trim();
    var account = parseServerOrHandle(raw);
    if (!account) {
      error.textContent =
        'Enter a server like mastodon.social, or a handle like @you@mastodon.social.';
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', 'interact-error');
      return;
    }

    clearError();
    remember(raw);
    submit.disabled = true;
    interactionUrl(account).then(function (url) {
      window.location.assign(url);
    });
  });

  function open(event) {
    var action = event.currentTarget.dataset.interact;
    title.textContent = TITLES[action] || title.textContent;
    clearError();
    submit.disabled = false;
    if (!invokers && !dialog.open) dialog.showModal();
  }

  function parseServerOrHandle(raw) {
    var text = raw
      .replace(/^@/, '')
      .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
      .split(/[/?#]/)[0];
    var at = text.lastIndexOf('@');
    var user = at === -1 ? '' : text.slice(0, at);
    var host = (at === -1 ? text : text.slice(at + 1)).toLowerCase();
    if (!HOST.test(host)) return null;
    if (at !== -1 && !/^[^\s@]+$/.test(user)) return null;
    return { user: user, host: host };
  }

  function clearError() {
    error.textContent = '';
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
  }

  function authorizeInteraction(host) {
    return 'https://' + host + '/authorize_interaction?uri=' + encodeURIComponent(postUrl);
  }

  function interactionUrl(account) {
    var fallback = authorizeInteraction(account.host);
    if (!account.user) return Promise.resolve(fallback);

    var resource = 'acct:' + account.user + '@' + account.host;
    var lookup =
      'https://' + account.host + '/.well-known/webfinger?resource=' + encodeURIComponent(resource);
    var controller = new AbortController();
    var timer = setTimeout(function () {
      controller.abort();
    }, LOOKUP_TIMEOUT);

    return fetch(lookup, {
      headers: { Accept: 'application/jrd+json' },
      signal: controller.signal,
    })
      .then(function (response) {
        return response.ok ? response.json() : null;
      })
      .then(function (jrd) {
        var links = (jrd && jrd.links) || [];
        for (var index = 0; index < links.length; index += 1) {
          var link = links[index];
          if (link.rel !== REMOTE_INTERACTION_REL || typeof link.template !== 'string') continue;
          var url = link.template.replace('{uri}', encodeURIComponent(postUrl));
          if (new URL(url).protocol === 'https:') return url;
        }
        return fallback;
      })
      .catch(function () {
        return fallback;
      })
      .then(function (url) {
        clearTimeout(timer);
        return url;
      });
  }

  function remembered() {
    try {
      return window.localStorage.getItem(STORAGE_KEY) || '';
    } catch {
      return '';
    }
  }

  function remember(raw) {
    try {
      window.localStorage.setItem(STORAGE_KEY, raw);
      return true;
    } catch {
      return false;
    }
  }
})();
