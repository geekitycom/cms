/* The Typeface form on the Look screen. Without this file every field stays
   open, and the server ignores the ones under a ticked "Theme's default".

   Here that box shows the theme's own choice and locks the fields, and the
   list beside the form shows choices that are not saved yet. `pageshow` covers a browser that
   restores the fields when somebody comes back to the page. */
(function () {
  var strengthGroup = document.querySelector('[data-strength-group]');
  var updates = Array.prototype.map.call(document.querySelectorAll('[data-font-role]'), enhance);

  if (strengthGroup) strengthGroup.addEventListener('change', updateStrength);
  window.addEventListener('pageshow', updateAll);
  updateAll();

  function updateAll() {
    updates.forEach(function (update) {
      update();
    });
    updateStrength();
  }

  function chosen(select) {
    return select.options[select.selectedIndex];
  }

  function enhance(group) {
    var role = group.getAttribute('data-font-role');
    var current = document.querySelector('[data-font-current="' + role + '"]');
    var themeDefault = group.querySelector('input[type="checkbox"]');
    var font = document.getElementById('font-' + role);
    var custom = document.getElementById('font-' + role + '-custom');
    var style = document.getElementById('font-' + role + '-style');
    var spacing = document.getElementById('font-' + role + '-spacing');
    var choice = group.querySelector('[data-typeface-choice]');

    group.addEventListener('input', update);
    return update;

    function update() {
      if (themeDefault.checked) {
        font.value = '';
        if (style) style.value = choice.getAttribute('data-theme-style');
        if (spacing) spacing.value = choice.getAttribute('data-theme-spacing');
      }
      choice.disabled = themeDefault.checked;
      var name = (font.value === 'custom' && custom.value.trim()) || chosen(font).text;
      current.textContent = style ? name + ', ' + chosen(style).text.toLowerCase() : name;
    }
  }

  function updateStrength() {
    if (!strengthGroup) return;
    var themeDefault = strengthGroup.querySelector('input[type="checkbox"]').checked;
    var choice = strengthGroup.querySelector('[data-typeface-choice]');
    if (themeDefault) {
      document.getElementById('text-strength').value = choice.getAttribute('data-theme-strength');
    }
    choice.disabled = themeDefault;
  }
})();
