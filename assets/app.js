/* ==========================================================================
   ود الخليفة — WAD AL-KHALIFA
   Static storefront logic: cart, demo checkout, receipt, local tracking
   ========================================================================== */
(function () {
  "use strict";

  var FEE_CENTS = 99;
  var CART_KEY = "wd.cart.v1";
  var ORDERS_KEY = "wd.orders.v1";
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  var CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

  var cart = [];
  var orders = [];
  var currentReceipt = null;
  var lastFocused = null;
  var toastTimer = null;

  /* ------------------------------ helpers -------------------------------- */

  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function $$(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }

  function formatPrice(cents) {
    return "$" + (cents / 100).toFixed(2);
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function normalizeEmail(value) {
    return String(value || "").trim().toLowerCase();
  }

  function maskEmail(email) {
    var parts = String(email || "").split("@");
    if (parts.length !== 2) return "***";
    var name = parts[0];
    var visible = name.slice(0, Math.min(2, name.length));
    return visible + "***@" + parts[1];
  }

  function randomToken(length, alphabet) {
    var chars = alphabet || CODE_ALPHABET;
    var out = "";
    var values = new Uint32Array(length);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(values);
    } else {
      for (var i = 0; i < length; i += 1) values[i] = Math.random() * 1e9;
    }
    for (var j = 0; j < length; j += 1) {
      out += chars.charAt(values[j] % chars.length);
    }
    return out;
  }

  function makeOrderNumber() {
    var number;
    var attempts = 0;
    do {
      number = "WK-" + randomToken(6);
      attempts += 1;
    } while (findOrder(number) && attempts < 20);
    return number;
  }

  function makeDemoCode() {
    return (
      "DEMO-" +
      randomToken(4) +
      "-" +
      randomToken(4) +
      "-" +
      randomToken(4)
    );
  }

  function formatDate(iso) {
    try {
      return new Intl.DateTimeFormat("ar-EG", {
        day: "numeric",
        month: "long",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(iso));
    } catch (error) {
      return iso;
    }
  }

  function readStorage(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      if (!raw) return fallback;
      var parsed = JSON.parse(raw);
      return parsed == null ? fallback : parsed;
    } catch (error) {
      return fallback;
    }
  }

  function writeStorage(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (error) {
      return false;
    }
  }

  function cartSubtotal() {
    return cart.reduce(function (sum, item) {
      return sum + item.price * item.qty;
    }, 0);
  }

  function cartCount() {
    return cart.reduce(function (sum, item) {
      return sum + item.qty;
    }, 0);
  }

  function findOrder(number) {
    var target = String(number || "").trim().toUpperCase();
    if (!target) return null;
    for (var i = 0; i < orders.length; i += 1) {
      if (String(orders[i].number).toUpperCase() === target) return orders[i];
    }
    return null;
  }

  function findCartItem(id) {
    for (var i = 0; i < cart.length; i += 1) {
      if (cart[i].id === id) return cart[i];
    }
    return null;
  }

  function saveCart() {
    writeStorage(CART_KEY, cart);
  }

  function saveOrders() {
    return writeStorage(ORDERS_KEY, orders.slice(0, 40));
  }

  function statusLabel(status) {
    if (status === "completed") return "مكتمل";
    if (status === "cancelled") return "ملغى";
    return "قيد التنفيذ";
  }

  function statusClass(status) {
    if (status === "completed") return "status-completed";
    if (status === "cancelled") return "status-cancelled";
    return "status-processing";
  }

  /* ------------------------------ toast ---------------------------------- */

  function showToast(message, isError) {
    var toast = $("#toast");
    var text = $("#toastText");
    if (!toast || !text) return;
    text.textContent = message;
    toast.classList.toggle("is-error", Boolean(isError));
    toast.classList.add("is-visible");
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      toast.classList.remove("is-visible");
    }, 3200);
  }

  /* ------------------------------- cart ---------------------------------- */

  function addToCart(button) {
    var id = button.getAttribute("data-add");
    var name = button.getAttribute("data-name") || "منتج";
    var price = parseInt(button.getAttribute("data-price"), 10);
    var kind = button.getAttribute("data-kind") || "digital";
    if (!id || !isFinite(price) || price < 0) return;

    var existing = findCartItem(id);
    if (existing) {
      existing.qty += 1;
    } else {
      cart.push({ id: id, name: name, price: price, kind: kind, qty: 1 });
    }
    saveCart();
    renderCart();
    bumpBadge();
    showToast("أُضيف إلى السلة: " + name);
  }

  function updateQty(id, delta) {
    var item = findCartItem(id);
    if (!item) return;
    item.qty += delta;
    if (item.qty <= 0) {
      cart = cart.filter(function (entry) {
        return entry.id !== id;
      });
    }
    saveCart();
    renderCart();
  }

  function removeItem(id) {
    cart = cart.filter(function (entry) {
      return entry.id !== id;
    });
    saveCart();
    renderCart();
    showToast("حُذف العنصر من السلة.");
  }

  function bumpBadge() {
    var badge = $("#cartCount");
    if (!badge) return;
    badge.classList.remove("is-bumping");
    void badge.offsetWidth;
    badge.classList.add("is-bumping");
  }

  function cartLineHtml(item, compact) {
    var letter = escapeHtml(item.name.trim().charAt(0) || "و");
    return (
      '<div class="' +
      (compact ? "drawer-line" : "cart-line") +
      '">' +
      '<span class="line-thumb" aria-hidden="true">' +
      letter +
      "</span>" +
      '<div class="line-main">' +
      "<b>" +
      escapeHtml(item.name) +
      "</b>" +
      "<small>" +
      (item.kind === "game"
        ? "شحن لعبة · تسليم سريع"
        : item.kind === "service"
          ? "خدمة تسويق · قيد التنسيق"
          : "تسليم رقمي فوري") +
      "</small>" +
      "</div>" +
      '<div class="qty-control" aria-label="الكمية">' +
      '<button type="button" data-qty="dec" data-id="' +
      escapeHtml(item.id) +
      '" aria-label="تقليل الكمية">−</button>' +
      "<span>" +
      item.qty +
      "</span>" +
      '<button type="button" data-qty="inc" data-id="' +
      escapeHtml(item.id) +
      '" aria-label="زيادة الكمية">+</button>' +
      "</div>" +
      '<span class="line-price">' +
      formatPrice(item.price * item.qty) +
      "</span>" +
      '<button class="line-remove" type="button" data-remove="' +
      escapeHtml(item.id) +
      '" aria-label="حذف ' +
      escapeHtml(item.name) +
      '">' +
      '<svg class="icon" aria-hidden="true"><use href="#i-trash"></use></svg>' +
      "</button>" +
      "</div>"
    );
  }

  function emptyCartHtml(compact) {
    return (
      '<div class="cart-empty">' +
      '<span class="cart-empty-icon"><svg class="icon" aria-hidden="true"><use href="#i-cart"></use></svg></span>' +
      "<b>سلتك فارغة</b>" +
      "<p>" +
      (compact
        ? "أضف منتجًا من المتجر للبدء."
        : "أضف لعبة أو بطاقة أو خدمة، ثم أكمل الطلب من هنا.") +
      "</p>" +
      (compact
        ? '<a class="btn btn-ghost btn-sm" href="#games" data-close-drawer>تصفح المتجر</a>'
        : '<a class="btn btn-gold btn-sm" href="#games">تصفح المتجر</a>') +
      "</div>"
    );
  }

  function renderCart() {
    var subtotal = cartSubtotal();
    var count = cartCount();
    var fee = subtotal > 0 ? FEE_CENTS : 0;
    var total = subtotal + fee;

    var checkoutLines = $("#checkoutLines");
    if (checkoutLines) {
      checkoutLines.innerHTML =
        cart.length === 0
          ? emptyCartHtml(false)
          : cart
              .map(function (item) {
                return cartLineHtml(item, false);
              })
              .join("");
    }

    var drawerLines = $("#drawerLines");
    if (drawerLines) {
      drawerLines.innerHTML =
        cart.length === 0
          ? emptyCartHtml(true)
          : cart
              .map(function (item) {
                return cartLineHtml(item, true);
              })
              .join("");
    }

    var countLabel = count === 1 ? "عنصر واحد" : count + " عناصر";
    var drawerCount = $("#drawerCount");
    if (drawerCount) drawerCount.textContent = countLabel;
    var cartItemsLabel = $("#cartItemsLabel");
    if (cartItemsLabel) cartItemsLabel.textContent = countLabel;
    var badge = $("#cartCount");
    if (badge) badge.textContent = String(count);

    var subEl = $("#sumSubtotal");
    if (subEl) subEl.textContent = formatPrice(subtotal);
    var feeEl = $("#sumFee");
    if (feeEl) feeEl.textContent = formatPrice(fee);
    var totalEl = $("#sumTotal");
    if (totalEl) totalEl.textContent = formatPrice(total);
    var drawerTotal = $("#drawerTotal");
    if (drawerTotal) drawerTotal.textContent = formatPrice(total);

    var placeBtn = $("#placeOrderBtn");
    if (placeBtn) placeBtn.disabled = cart.length === 0;

    var hasGame = cart.some(function (item) {
      return item.kind === "game";
    });
    var hasService = cart.some(function (item) {
      return item.kind === "service";
    });
    var gameFields = $("#gameFields");
    var serverField = $("#serverField");
    var growthFields = $("#growthFields");
    var growthLinkField = $("#growthLinkField");
    if (gameFields) gameFields.hidden = !hasGame;
    if (serverField) serverField.hidden = !hasGame;
    if (growthFields) growthFields.hidden = !hasService;
    if (growthLinkField) growthLinkField.hidden = !hasService;
  }

  /* ---------------------------- cart drawer ------------------------------ */

  function openDrawer() {
    var drawer = $("#cartDrawer");
    var overlay = $("#overlay");
    var cartBtn = $("#cartBtn");
    if (!drawer || !overlay) return;
    lastFocused = document.activeElement;
    drawer.classList.add("is-open");
    drawer.setAttribute("aria-hidden", "false");
    drawer.removeAttribute("inert");
    overlay.hidden = false;
    overlay.classList.add("is-open");
    document.body.classList.add("no-scroll");
    if (cartBtn) cartBtn.setAttribute("aria-expanded", "true");
    var close = $("#drawerClose");
    if (close) close.focus();
  }

  function closeDrawer(returnFocus) {
    var drawer = $("#cartDrawer");
    var overlay = $("#overlay");
    var cartBtn = $("#cartBtn");
    if (!drawer || !overlay) return;
    drawer.classList.remove("is-open");
    drawer.setAttribute("aria-hidden", "true");
    drawer.setAttribute("inert", "");
    overlay.classList.remove("is-open");
    overlay.hidden = true;
    document.body.classList.remove("no-scroll");
    if (cartBtn) cartBtn.setAttribute("aria-expanded", "false");
    if (returnFocus && lastFocused && typeof lastFocused.focus === "function") {
      lastFocused.focus();
    }
  }

  /* ------------------------------ receipt -------------------------------- */

  function renderReceipt(order) {
    var content = $("#receiptContent");
    if (!content || !order) return;

    var itemsHtml = order.items
      .map(function (item) {
        var code =
          order.status !== "cancelled" && item.code
            ? '<span class="receipt-code">' + escapeHtml(item.code) + "</span>"
            : "";
        var delivery =
          item.kind === "game"
            ? "شحن لعبة"
            : item.kind === "service"
              ? "خدمة تسويق"
              : item.kind === "subscription"
                ? "اشتراك رقمي"
                : "بطاقة رقمية";
        return (
          '<div class="receipt-item">' +
          "<div>" +
          "<b>" +
          escapeHtml(item.name) +
          " × " +
          item.qty +
          "</b>" +
          "<small>" +
          delivery +
          "</small>" +
          code +
          "</div>" +
          '<span class="price">' +
          formatPrice(item.price * item.qty) +
          "</span>" +
          "</div>"
        );
      })
      .join("");

    var deliveryRows = "";
    if (order.playerId) {
      deliveryRows +=
        "<div><span>معرّف اللاعب</span><b class=\"mono\">" +
        escapeHtml(order.playerId) +
        "</b></div>";
    }
    if (order.server) {
      deliveryRows +=
        "<div><span>السيرفر / المنطقة</span><b>" + escapeHtml(order.server) + "</b></div>";
    }
    if (order.projectName) {
      deliveryRows +=
        "<div><span>المشروع</span><b>" + escapeHtml(order.projectName) + "</b></div>";
    }

    content.innerHTML =
      '<div class="receipt-sheet">' +
      '<div class="receipt-sheet-head">' +
      "<div>" +
      "<h3>ود الخليفة</h3>" +
      "<small>إيصال طلب تجريبي — نسخة العرض</small>" +
      "</div>" +
      '<span class="status-badge ' +
      statusClass(order.status) +
      '">' +
      statusLabel(order.status) +
      "</span>" +
      "</div>" +
      '<div class="receipt-meta">' +
      "<div><span>رقم الطلب</span><b class=\"mono\">" +
      escapeHtml(order.number) +
      "</b></div>" +
      "<div><span>التاريخ</span><b>" +
      formatDate(order.createdAt) +
      "</b></div>" +
      "<div><span>البريد</span><b class=\"mono\">" +
      escapeHtml(order.email) +
      "</b></div>" +
      "<div><span>الإجمالي</span><b>" +
      formatPrice(order.totalCents) +
      "</b></div>" +
      deliveryRows +
      "</div>" +
      '<div class="receipt-items">' +
      itemsHtml +
      "</div>" +
      '<div class="receipt-totals">' +
      "<div><span>المجموع الفرعي</span><bdi>" +
      formatPrice(order.subtotalCents) +
      "</bdi></div>" +
      "<div><span>رسوم المعالجة</span><bdi>" +
      formatPrice(order.feeCents) +
      "</bdi></div>" +
      '<div class="grand"><span>الإجمالي</span><bdi>' +
      formatPrice(order.totalCents) +
      "</bdi></div>" +
      "</div>" +
      (order.note
        ? '<div class="receipt-demo"><b>ملاحظتك:</b> ' + escapeHtml(order.note) + "</div>"
        : "") +
      '<div class="receipt-demo">' +
      "هذا طلب تجريبي محفوظ في متصفحك فقط. لا توجد عملية دفع حقيقية، ولا تُرسل البيانات إلى أي جهة." +
      "</div>" +
      (order.status === "processing"
        ? '<div class="dialog-actions" style="margin-top: 12px">' +
          '<button class="btn btn-emerald btn-sm" type="button" data-complete-order="' +
          escapeHtml(order.number) +
          '">محاكاة إكمال التسليم (تجريبي)</button>' +
          "</div>"
        : "") +
      "</div>";

    var copyBtn = $("#copyOrderNumber");
    if (copyBtn) {
      copyBtn.setAttribute("data-order-number", order.number);
    }
  }

  function openReceipt(order) {
    var dialog = $("#receiptDialog");
    if (!dialog || !order) return;
    currentReceipt = order;
    renderReceipt(order);
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
  }

  function completeOrder(number) {
    var order = findOrder(number);
    if (!order || order.status !== "processing") return;

    order.items.forEach(function (item) {
      if (!item.code && item.kind !== "service") {
        item.code = makeDemoCode();
      }
      item.deliveryStatus = "delivered";
    });
    order.status = "completed";
    order.completedAt = new Date().toISOString();
    order.events.push({
      title: "اكتمل الطلب",
      note: "تم تسليم جميع العناصر (محاكاة تجريبية).",
      at: order.completedAt,
    });
    saveOrders();
    renderReceipt(order);

    var trackNumber = $("#trackNumber");
    if (trackNumber && trackNumber.value.trim().toUpperCase() === order.number.toUpperCase()) {
      renderTrackResult(order);
    }
    showToast("تم إكمال الطلب التجريبي وتسليم الأكواد.");
  }

  /* ------------------------------ checkout ------------------------------- */

  function setFieldError(input, errorEl, show) {
    if (!input || !errorEl) return;
    if (show) {
      input.setAttribute("aria-invalid", "true");
      errorEl.classList.add("is-visible");
    } else {
      input.removeAttribute("aria-invalid");
      errorEl.classList.remove("is-visible");
    }
  }

  function clearErrors() {
    [
      ["#email", "#emailError"],
      ["#playerId", "#playerIdError"],
      ["#projectName", "#projectNameError"],
    ].forEach(function (pair) {
      var input = $(pair[0]);
      var error = $(pair[1]);
      if (input && error) setFieldError(input, error, false);
    });
  }

  function handlePlaceOrder(event) {
    if (event) event.preventDefault();
    clearErrors();

    if (cart.length === 0) {
      showToast("السلة فارغة. أضف عنصرًا أولًا.", true);
      return;
    }

    var emailInput = $("#email");
    var playerInput = $("#playerId");
    var serverInput = $("#server");
    var projectInput = $("#projectName");
    var projectLinkInput = $("#projectLink");
    var noteInput = $("#note");
    var termsInput = $("#terms");

    var email = emailInput ? emailInput.value.trim() : "";
    var playerId = playerInput ? playerInput.value.trim() : "";
    var server = serverInput ? serverInput.value.trim() : "";
    var projectName = projectInput ? projectInput.value.trim() : "";
    var projectLink = projectLinkInput ? projectLinkInput.value.trim() : "";
    var note = noteInput ? noteInput.value.trim() : "";
    var hasGame = cart.some(function (item) {
      return item.kind === "game";
    });
    var hasService = cart.some(function (item) {
      return item.kind === "service";
    });

    var firstInvalid = null;

    if (!EMAIL_RE.test(email)) {
      setFieldError(emailInput, $("#emailError"), true);
      firstInvalid = firstInvalid || emailInput;
    }
    if (hasGame && !playerId) {
      setFieldError(playerInput, $("#playerIdError"), true);
      firstInvalid = firstInvalid || playerInput;
    }
    if (hasService && !projectName) {
      setFieldError(projectInput, $("#projectNameError"), true);
      firstInvalid = firstInvalid || projectInput;
    }
    if (firstInvalid) {
      firstInvalid.focus();
      showToast("راجع الحقول المعلّمة بالأحمر.", true);
      return;
    }
    if (!termsInput || !termsInput.checked) {
      if (termsInput) termsInput.focus();
      showToast("يجب الموافقة على الشروط وسياسة الاسترداد.", true);
      return;
    }

    var now = new Date().toISOString();
    var subtotal = cartSubtotal();
    var fee = subtotal > 0 ? FEE_CENTS : 0;
    var hasDigital = cart.some(function (item) {
      return item.kind === "digital" || item.kind === "subscription";
    });
    var allInstant = cart.every(function (item) {
      return item.kind === "digital" || item.kind === "subscription";
    });

    var order = {
      number: makeOrderNumber(),
      email: email,
      playerId: hasGame ? playerId : "",
      server: hasGame ? server : "",
      projectName: hasService ? projectName : "",
      projectLink: hasService ? projectLink : "",
      note: note,
      items: cart.map(function (item) {
        var instant = item.kind === "digital" || item.kind === "subscription";
        return {
          id: item.id,
          name: item.name,
          price: item.price,
          qty: item.qty,
          kind: item.kind,
          deliveryStatus: instant ? "delivered" : "processing",
          code: instant ? makeDemoCode() : "",
        };
      }),
      subtotalCents: subtotal,
      feeCents: fee,
      taxCents: 0,
      totalCents: subtotal + fee,
      status: allInstant ? "completed" : "processing",
      createdAt: now,
      paidAt: now,
      completedAt: allInstant ? now : null,
      events: [
        { title: "تم إنشاء الطلب", note: "طلب تجريبي في نسخة العرض.", at: now },
        { title: "تم تأكيد الطلب", note: "لم تُخصم أي مبالغ حقيقية.", at: now },
      ],
    };

    if (allInstant) {
      order.events.push({
        title: "اكتمل الطلب",
        note: "تم تسليم الأكواد الرقمية فورًا.",
        at: now,
      });
    } else if (hasDigital) {
      order.events.push({
        title: "تسليم جزئي",
        note: "سُلّمت العناصر الرقمية، وبقية العناصر قيد التنفيذ.",
        at: now,
      });
    } else {
      order.events.push({
        title: "قيد التنفيذ",
        note: "سيتم تحديث الحالة بعد إتمام التسليم.",
        at: now,
      });
    }

    orders.unshift(order);
    if (!saveOrders()) {
      showToast("تعذر الحفظ في المتصفح. تحقق من إعدادات التخزين.", true);
      return;
    }

    cart = [];
    saveCart();
    renderCart();
    if (emailInput) emailInput.value = "";
    if (playerInput) playerInput.value = "";
    if (serverInput) serverInput.value = "";
    if (projectInput) projectInput.value = "";
    if (projectLinkInput) projectLinkInput.value = "";
    if (noteInput) noteInput.value = "";
    if (termsInput) termsInput.checked = false;
    var noteCount = $("#noteCount");
    if (noteCount) noteCount.textContent = "0";
    closeDrawer(false);
    openReceipt(order);
    showToast("تم إنشاء الطلب التجريبي " + order.number);
  }

  /* ------------------------------- track --------------------------------- */

  function renderTrackResult(order) {
    var result = $("#trackResult");
    if (!result) return;

    var eventsHtml = order.events
      .map(function (event) {
        return (
          '<div class="timeline-item is-done">' +
          '<span class="timeline-dot"><svg class="icon" aria-hidden="true"><use href="#i-check"></use></svg></span>' +
          '<div class="timeline-body">' +
          "<b>" +
          escapeHtml(event.title) +
          "</b>" +
          "<small>" +
          formatDate(event.at) +
          (event.note ? " — " + escapeHtml(event.note) : "") +
          "</small>" +
          "</div>" +
          "</div>"
        );
      })
      .join("");

    var itemsHtml = order.items
      .map(function (item) {
        return (
          '<div class="track-item">' +
          "<span>" +
          escapeHtml(item.name) +
          " × " +
          item.qty +
          "</span>" +
          "<bdi>" +
          formatPrice(item.price * item.qty) +
          "</bdi>" +
          "</div>"
        );
      })
      .join("");

    result.innerHTML =
      '<div class="panel-head">' +
      "<h3>حالة الطلب</h3>" +
      '<button class="btn btn-ghost btn-sm" type="button" data-open-receipt="' +
      escapeHtml(order.number) +
      '">عرض الإيصال والأكواد</button>' +
      "</div>" +
      '<div class="panel-body">' +
      '<div class="order-head">' +
      "<div>" +
      '<span class="num">' +
      escapeHtml(order.number) +
      "</span>" +
      "<small>أُنشئ في " +
      formatDate(order.createdAt) +
      " — " +
      escapeHtml(maskEmail(order.email)) +
      "</small>" +
      "</div>" +
      '<span class="status-badge ' +
      statusClass(order.status) +
      '">' +
      statusLabel(order.status) +
      "</span>" +
      "</div>" +
      '<div class="timeline">' +
      eventsHtml +
      "</div>" +
      '<div class="track-items">' +
      itemsHtml +
      '<div class="track-item" style="margin-top: 4px; padding-top: 8px; border-top: 1px solid var(--line)">' +
      "<span><b>الإجمالي</b></span>" +
      "<bdi style=\"color: var(--gold-2); font-size: 0.92rem\">" +
      formatPrice(order.totalCents) +
      "</bdi>" +
      "</div>" +
      "</div>" +
      '<p class="field-hint" style="margin-top: 12px">لأسباب الخصوصية، لا تُعرض أكواد التسليم في هذه البطاقة. افتح الإيصال لعرضها — الإيصال متاح على هذا المتصفح فقط.</p>' +
      "</div>";
  }

  function handleTrack(event) {
    if (event) event.preventDefault();
    var numberInput = $("#trackNumber");
    var emailInput = $("#trackEmail");
    var result = $("#trackResult");
    if (!numberInput || !emailInput || !result) return;

    var number = numberInput.value.trim().toUpperCase();
    var email = normalizeEmail(emailInput.value);

    if (!number || !EMAIL_RE.test(email)) {
      result.innerHTML =
        '<div class="panel-head"><h3>حالة الطلب</h3></div>' +
        '<div class="panel-body"><div class="track-placeholder">' +
        '<svg class="icon" aria-hidden="true"><use href="#i-alert"></use></svg>' +
        "<b>بيانات ناقصة</b>" +
        "<p>أدخل رقم الطلب والبريد المستخدم عند إنشاء الطلب.</p>" +
        "</div></div>";
      showToast("أدخل رقم الطلب والبريد بشكل صحيح.", true);
      return;
    }

    var order = findOrder(number);
    if (!order || normalizeEmail(order.email) !== email) {
      result.innerHTML =
        '<div class="panel-head"><h3>حالة الطلب</h3></div>' +
        '<div class="panel-body"><div class="track-placeholder">' +
        '<svg class="icon" aria-hidden="true"><use href="#i-search"></use></svg>' +
        "<b>لم نعثر على طلب مطابق</b>" +
        "<p>تأكد من رقم الطلب والبريد. الطلبات التجريبية محفوظة في هذا المتصفح فقط، لذا لن تظهر على جهاز آخر.</p>" +
        "</div></div>";
      showToast("لم نعثر على طلب بهذه البيانات.", true);
      return;
    }

    renderTrackResult(order);
    showToast("تم العثور على الطلب.");
  }

  /* ------------------------------ dialogs -------------------------------- */

  function openPolicy(name) {
    var map = {
      terms: "#policyTerms",
      privacy: "#policyPrivacy",
      refund: "#policyRefund",
    };
    var dialog = $(map[name]);
    if (!dialog) return;
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
  }

  function initDialogs() {
    $$("dialog").forEach(function (dialog) {
      $$("[data-close]", dialog).forEach(function (button) {
        button.addEventListener("click", function () {
          dialog.close();
        });
      });
      dialog.addEventListener("click", function (event) {
        if (event.target === dialog) dialog.close();
      });
    });

    $("#printReceipt")?.addEventListener("click", function () {
      window.print();
    });

    $("#copyOrderNumber")?.addEventListener("click", function () {
      var number = this.getAttribute("data-order-number") || (currentReceipt && currentReceipt.number);
      if (!number) return;
      var value = String(number);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(value).then(
          function () {
            showToast("نُسخ رقم الطلب: " + value);
          },
          function () {
            showToast("تعذر النسخ تلقائيًا. انسخ الرقم يدويًا.", true);
          },
        );
      } else {
        showToast("رقم الطلب: " + value);
      }
    });
  }

  /* ------------------------------ filters -------------------------------- */

  function initFilters() {
    var buttons = $$(".filter");
    var cards = $$("#gamesGrid .product-card");
    if (!buttons.length || !cards.length) return;

    buttons.forEach(function (button) {
      button.addEventListener("click", function () {
        var filter = button.getAttribute("data-filter") || "all";
        buttons.forEach(function (other) {
          var active = other === button;
          other.classList.toggle("is-active", active);
          other.setAttribute("aria-pressed", active ? "true" : "false");
        });
        cards.forEach(function (card) {
          var match = filter === "all" || card.getAttribute("data-game") === filter;
          card.classList.toggle("is-hidden", !match);
        });
      });
    });
  }

  /* ------------------------------ reveal --------------------------------- */

  function initReveal() {
    var items = $$(".reveal");
    if (!items.length) return;

    if (!("IntersectionObserver" in window)) {
      items.forEach(function (item) {
        item.classList.add("is-visible");
      });
      return;
    }

    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -30px 0px" },
    );

    items.forEach(function (item) {
      observer.observe(item);
    });
  }

  function initCounters() {
    var counters = $$(".count");
    if (!counters.length) return;

    var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    function animate(el) {
      var target = parseFloat(el.getAttribute("data-count")) || 0;
      var decimals = parseInt(el.getAttribute("data-decimals"), 10) || 0;
      var suffix = el.getAttribute("data-suffix") || "";
      el.dir = "ltr";
      if (reduced) {
        el.textContent = target.toFixed(decimals) + suffix;
        return;
      }
      var start = null;
      var duration = 1300;

      function step(timestamp) {
        if (!start) start = timestamp;
        var progress = Math.min((timestamp - start) / duration, 1);
        var eased = 1 - Math.pow(1 - progress, 3);
        el.textContent = (target * eased).toFixed(decimals) + suffix;
        if (progress < 1) window.requestAnimationFrame(step);
      }

      window.requestAnimationFrame(step);
    }

    if (!("IntersectionObserver" in window)) {
      counters.forEach(animate);
      return;
    }

    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          animate(entry.target);
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.4 },
    );

    counters.forEach(function (counter) {
      observer.observe(counter);
    });
  }

  /* ---------------------------- header / menu ---------------------------- */

  function initHeader() {
    var header = $("#siteHeader");
    if (!header) return;

    function onScroll() {
      header.classList.toggle("is-scrolled", window.scrollY > 12);
    }

    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });

    var menuBtn = $("#menuBtn");
    var menu = $("#mobileMenu");
    if (!menuBtn || !menu) return;

    function closeMenu(returnFocus) {
      menu.classList.remove("is-open");
      menu.setAttribute("inert", "");
      menuBtn.setAttribute("aria-expanded", "false");
      if (returnFocus) menuBtn.focus();
    }

    menu.setAttribute("inert", "");

    menuBtn.addEventListener("click", function () {
      var open = !menu.classList.contains("is-open");
      menu.classList.toggle("is-open", open);
      menuBtn.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) {
        menu.removeAttribute("inert");
        var first = $("a", menu);
        if (first) first.focus();
      } else {
        menu.setAttribute("inert", "");
      }
    });

    $$("a", menu).forEach(function (link) {
      link.addEventListener("click", function () {
        closeMenu(false);
      });
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") closeMenu(true);
    });

    window.addEventListener("resize", function () {
      if (window.innerWidth > 1080) closeMenu(false);
    });
  }

  /* ------------------------------- init ---------------------------------- */

  function init() {
    var storedCart = readStorage(CART_KEY, []);
    if (Array.isArray(storedCart)) {
      cart = storedCart
        .filter(function (item) {
          return item && item.id && isFinite(item.price) && item.qty > 0;
        })
        .map(function (item) {
          return {
            id: String(item.id),
            name: String(item.name || "منتج"),
            price: parseInt(item.price, 10),
            kind: ["game", "digital", "subscription", "service"].indexOf(item.kind) >= 0 ? item.kind : "digital",
            qty: Math.min(parseInt(item.qty, 10) || 1, 20),
          };
        });
    }

    var storedOrders = readStorage(ORDERS_KEY, []);
    if (Array.isArray(storedOrders)) {
      orders = storedOrders.filter(function (order) {
        return order && order.number && Array.isArray(order.items);
      });
    }

    renderCart();
    initFilters();
    initReveal();
    initCounters();
    initHeader();
    initDialogs();

    var cartDrawer = $("#cartDrawer");
    if (cartDrawer) cartDrawer.setAttribute("inert", "");

    document.addEventListener("click", function (event) {
      var addButton = event.target.closest("[data-add]");
      if (addButton) {
        addToCart(addButton);
        return;
      }

      var qtyButton = event.target.closest("[data-qty]");
      if (qtyButton) {
        updateQty(
          qtyButton.getAttribute("data-id"),
          qtyButton.getAttribute("data-qty") === "inc" ? 1 : -1,
        );
        return;
      }

      var removeButton = event.target.closest("[data-remove]");
      if (removeButton) {
        removeItem(removeButton.getAttribute("data-remove"));
        return;
      }

      var policyButton = event.target.closest("[data-policy]");
      if (policyButton) {
        event.preventDefault();
        event.stopPropagation();
        openPolicy(policyButton.getAttribute("data-policy"));
        return;
      }

      var completeButton = event.target.closest("[data-complete-order]");
      if (completeButton) {
        completeOrder(completeButton.getAttribute("data-complete-order"));
        return;
      }

      var receiptButton = event.target.closest("[data-open-receipt]");
      if (receiptButton) {
        var order = findOrder(receiptButton.getAttribute("data-open-receipt"));
        if (order) openReceipt(order);
        return;
      }

      if (event.target.closest("[data-close-drawer]")) {
        closeDrawer(false);
      }
    });

    var cartBtn = $("#cartBtn");
    if (cartBtn) {
      cartBtn.addEventListener("click", openDrawer);
    }
    var drawerClose = $("#drawerClose");
    if (drawerClose) {
      drawerClose.addEventListener("click", function () {
        closeDrawer(true);
      });
    }
    var overlay = $("#overlay");
    if (overlay) {
      overlay.addEventListener("click", function () {
        closeDrawer(true);
      });
    }
    var drawerContinue = $("#drawerContinue");
    if (drawerContinue) {
      drawerContinue.addEventListener("click", function () {
        closeDrawer(true);
      });
    }
    var drawerCheckout = $("#drawerCheckout");
    if (drawerCheckout) {
      drawerCheckout.addEventListener("click", function () {
        closeDrawer(false);
      });
    }

    var checkoutForm = $("#checkoutForm");
    if (checkoutForm) {
      checkoutForm.addEventListener("submit", handlePlaceOrder);
    }

    var noteInput = $("#note");
    var noteCount = $("#noteCount");
    if (noteInput && noteCount) {
      noteInput.addEventListener("input", function () {
        noteCount.textContent = String(noteInput.value.length);
      });
    }

    [
      ["#email", "#emailError"],
      ["#playerId", "#playerIdError"],
      ["#projectName", "#projectNameError"],
    ].forEach(function (pair) {
      var input = $(pair[0]);
      var error = $(pair[1]);
      if (input && error) {
        input.addEventListener("input", function () {
          setFieldError(input, error, false);
        });
      }
    });

    var trackForm = $("#trackForm");
    if (trackForm) {
      trackForm.addEventListener("submit", handleTrack);
    }

    $$(".faq-item").forEach(function (item) {
      item.addEventListener("toggle", function () {
        if (!item.open) return;
        $$(".faq-item").forEach(function (other) {
          if (other !== item) other.open = false;
        });
      });
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && $("#cartDrawer")?.classList.contains("is-open")) {
        closeDrawer(true);
      }
    });

    // Keep the drawer in sync if the cart changes in another tab.
    window.addEventListener("storage", function (event) {
      if (event.key === CART_KEY) {
        var next = readStorage(CART_KEY, []);
        cart = Array.isArray(next) ? next : [];
        renderCart();
      }
      if (event.key === ORDERS_KEY) {
        var nextOrders = readStorage(ORDERS_KEY, []);
        orders = Array.isArray(nextOrders) ? nextOrders : [];
      }
    });

    // Deep-link to a demo receipt is not supported; orders stay local.
    if (window.location.hash === "#checkout" && cart.length === 0) {
      // No-op: the empty state already explains how to add items.
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
