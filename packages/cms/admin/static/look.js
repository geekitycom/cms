/* The Typeface form on the Look screen. Without this file every field stays
   open, and the server ignores the ones under a ticked "Theme's default".

   Here that box shows the theme's own choice and locks the fields, a new font
   brings the style it is drawn in by default, and the list beside the form
   shows choices that are not saved yet. `pageshow` covers a browser that
   restores the fields when somebody comes back to the page. */
(function () {
  var strengthGroup = document.querySelector('[data-strength-group]');
  var bodySelect = document.getElementById('font-body');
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
    var usualStyle = chosen(font).getAttribute('data-style');

    group.addEventListener('input', function () {
      update();
      updateStrength();
    });
    return update;

    function update() {
      if (themeDefault.checked) font.value = '';
      var nextUsual = chosen(font).getAttribute('data-style');
      if (style && (themeDefault.checked || style.value === usualStyle)) style.value = nextUsual;
      usualStyle = nextUsual;

      group.querySelector('[data-typeface-choice]').disabled = themeDefault.checked;
      var name = (font.value === 'custom' && custom.value.trim()) || chosen(font).text;
      current.textContent = style ? name + ', ' + chosen(style).text.toLowerCase() : name;
    }
  }

  function updateStrength() {
    if (!strengthGroup) return;
    var themeDefault = strengthGroup.querySelector('input[type="checkbox"]').checked;
    var strength = document.getElementById('text-strength');
    if (themeDefault) strength.value = chosen(bodySelect).getAttribute('data-strength');
    strengthGroup.querySelector('[data-typeface-choice]').disabled = themeDefault;
  }
})();
