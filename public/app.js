// Hive client script. No libraries.
// - <select data-cookie="theme|lang">: writes the cookie; a theme applies at once, a language reloads the page.
// - <form data-confirm="question">: asks before the form is sent.
// - <select data-submit="saved value">: choosing with the pointer sends its form. With the keyboard,
//   where arrows change the value on the way, Enter or leaving the field sends and Escape goes back.
// - <button data-copy="text" data-copied="label">: copies the text, then gets the class "done" and
//   the label is written into the element after it; where the browser cannot copy, it selects the
//   value before the button so it can be copied by hand.
// - [data-expand] button: toggles the "expanded" class of the [data-expandable] element in its parent.
//   Keep the button beside the value, not inside it: the value is clipped while collapsed.
(function () {
  "use strict";

  var doc = globalThis.document;
  var win = globalThis.window;

  function writeCookie(name, value) {
    doc.cookie = name + "=" + encodeURIComponent(value) + "; path=/; max-age=31536000; samesite=lax";
  }

  function select(node) {
    if (node === null) return;
    var range = doc.createRange();
    range.selectNodeContents(node);
    var selection = win.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function copy(button) {
    var value = button.dataset.copy;
    var fallback = function () {
      select(button.previousElementSibling);
    };
    var clipboard = win.navigator.clipboard;
    if (clipboard === undefined) {
      fallback();
      return;
    }
    clipboard.writeText(value).then(function () {
      var status = button.nextElementSibling;
      button.classList.add("done");
      status.textContent = button.dataset.copied;
      win.clearTimeout(Number(button.dataset.timer));
      button.dataset.timer = String(
        win.setTimeout(function () {
          button.classList.remove("done");
          status.textContent = "";
        }, 2000),
      );
    }, fallback);
  }

  // Selects whose value was last changed from the keyboard.
  var typed = new WeakSet();

  function sender(node) {
    return node instanceof win.HTMLSelectElement && node.dataset.submit !== undefined ? node : null;
  }

  function send(select) {
    if (select.value === select.dataset.submit) return;
    select.dataset.submit = select.value;
    select.form.requestSubmit();
  }

  doc.addEventListener("keydown", function (event) {
    var select = sender(event.target);
    if (select === null || event.key === "Tab" || event.key === "Shift") return;
    if (event.key === "Escape") {
      select.value = select.dataset.submit;
    } else if (event.key === "Enter") {
      if (select.value === select.dataset.submit) return;
      event.preventDefault();
      send(select);
    } else {
      typed.add(select);
    }
  });

  doc.addEventListener("pointerdown", function (event) {
    var select = sender(event.target);
    if (select !== null) typed.delete(select);
  });

  doc.addEventListener("focusout", function (event) {
    var select = sender(event.target);
    if (select !== null) send(select);
  });

  doc.addEventListener("change", function (event) {
    var target = event.target;
    if (!(target instanceof win.HTMLSelectElement)) return;
    if (sender(target) !== null && !typed.has(target)) send(target);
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
    var button = target.closest("[data-copy]");
    if (button !== null) {
      copy(button);
      return;
    }
    var toggle = target.closest("[data-expand]");
    if (toggle === null) return;
    if (toggle.parentElement === null) return;
    var box = toggle.parentElement.querySelector("[data-expandable]");
    if (box === null) return;
    var expanded = box.classList.toggle("expanded");
    toggle.setAttribute("aria-expanded", String(expanded));
  });
})();
