// Hive client script. No libraries.
// - <select data-cookie="theme|lang">: writes the cookie; a theme applies at once, a language reloads the page.
// - <form data-confirm="question">: asks before the form is sent.
// - [data-expand] button: toggles the "expanded" class of the [data-expandable] element in its parent.
//   Keep the button beside the value, not inside it: the value is clipped while collapsed.
(function () {
  "use strict";

  var doc = globalThis.document;
  var win = globalThis.window;

  function writeCookie(name, value) {
    doc.cookie = name + "=" + encodeURIComponent(value) + "; path=/; max-age=31536000; samesite=lax";
  }

  doc.addEventListener("change", function (event) {
    var target = event.target;
    if (!(target instanceof win.HTMLSelectElement)) return;
    var name = target.dataset.cookie;
    if (name === undefined) return;
    writeCookie(name, target.value);
    if (name === "theme") {
      doc.documentElement.dataset.theme = target.value;
    } else {
      win.location.reload();
    }
  });

  doc.addEventListener("submit", function (event) {
    var target = event.target;
    if (!(target instanceof win.HTMLFormElement)) return;
    var question = target.dataset.confirm;
    if (question !== undefined && !win.confirm(question)) event.preventDefault();
  });

  doc.addEventListener("click", function (event) {
    var target = event.target;
    if (!(target instanceof win.Element)) return;
    var toggle = target.closest("[data-expand]");
    if (toggle === null) return;
    if (toggle.parentElement === null) return;
    var box = toggle.parentElement.querySelector("[data-expandable]");
    if (box === null) return;
    var expanded = box.classList.toggle("expanded");
    toggle.setAttribute("aria-expanded", String(expanded));
  });
})();
