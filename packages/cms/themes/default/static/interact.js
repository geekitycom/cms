(function () {
  var CONTROLS =
    '<div class="interact-buttons">' +
    '<button type="button" commandfor="interact-dialog" command="show-modal" data-interact="like">Like</button>' +
    '<button type="button" commandfor="interact-dialog" command="show-modal" data-interact="boost">Boost</button>' +
    '<button type="button" commandfor="interact-dialog" command="show-modal" data-interact="reply">Reply</button>' +
    '</div>' +
    '<dialog id="interact-dialog" class="interact-dialog" aria-labelledby="interact-dialog-title" aria-describedby="interact-dialog-help">' +
    '<h2 class="interact-dialog-title" id="interact-dialog-title">Like, boost or reply</h2>' +
    '<p class="interact-help" id="interact-dialog-help">Likes, boosts and replies come from your own Mastodon or other fediverse account. Enter your server and it opens this post for you.</p>' +
    '<form class="interact-form">' +
    '<label for="interact-server">Your server or handle</label>' +
    '<div class="interact-row">' +
    '<input id="interact-server" name="server" type="text" placeholder="mastodon.social" autocomplete="off" autocapitalize="off" spellcheck="false">' +
    '<button type="submit">Go</button>' +
    '</div>' +
    '<p class="interact-error" id="interact-error" aria-live="assertive"></p>' +
    '</form>' +
    '<p class="interact-fallback">' +
    '<label for="interact-url">Or paste this post\'s address into your app\'s search:</label>' +
    '<input id="interact-url" type="text" readonly>' +
    '</p>' +
    '<button type="button" class="interact-close" commandfor="interact-dialog" command="close">Cancel</button>' +
    '</dialog>';

  var dialog = document.getElementById('interact-dialog') || replaceAddressWithControls();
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

  function replaceAddressWithControls() {
    var section = document.querySelector('.interact[data-uri]');
    var address = section && section.querySelector('.interact-address');
    if (!address) return null;

    var controls = document.createElement('template');
    controls.innerHTML = CONTROLS;
    var drawn = controls.content.querySelector('dialog');
    drawn.dataset.uri = section.dataset.uri;
    drawn.querySelector('#interact-url').value = section.dataset.uri;
    address.replaceWith(controls.content);
    return drawn;
  }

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
