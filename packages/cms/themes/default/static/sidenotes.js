(function () {
  var GAP = 12;

  var section = document.querySelector('.footnotes');
  if (!section) return;

  var text = section.parentElement;
  var notes = Array.from(section.querySelectorAll('.footnote-item'), function (item) {
    var links = Array.from(
      text.querySelectorAll('.footnote-ref a[href="#' + CSS.escape(item.id) + '"]'),
    );
    var inText = links.find(function (link) {
      return !section.contains(link);
    });

    links.forEach(function (link) {
      ['mouseenter', 'focus'].forEach(function (type) {
        link.addEventListener(type, function () {
          item.classList.add('is-referenced');
        });
      });
      ['mouseleave', 'blur'].forEach(function (type) {
        link.addEventListener(type, function () {
          item.classList.remove('is-referenced');
        });
      });
    });

    return { item: item, reference: inText && inText.parentElement };
  });

  function place() {
    var origin = text.getBoundingClientRect().top;
    var free = 0;
    notes.forEach(function (note) {
      // Only a reference on screen has a height: not one in another note or a closed <details>.
      var wanted =
        note.reference && note.reference.checkVisibility()
          ? note.reference.getBoundingClientRect().top - origin
          : free;
      var top = Math.max(free, wanted);
      note.item.style.setProperty('--sidenote-top', top + 'px');
      free = top + note.item.offsetHeight + GAP;
    });
  }

  text.classList.add('has-sidenotes');
  var observer = new ResizeObserver(place);
  observer.observe(text);
  notes.forEach(function (note) {
    observer.observe(note.item);
  });
})();
