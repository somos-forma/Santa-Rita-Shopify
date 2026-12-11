import { CartAddEvent } from '@theme/events';

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-card-quantity-change]');
  if (!button) return;
  const control = button.closest('.santa-rita-product-card__amount');
  const input = control?.querySelector('input[name="quantity"]');
  if (!input) return;
  const current = Number(input.value);
  input.value = String(Math.max(1, (Number.isFinite(current) ? Math.floor(current) : 1) + Number(button.dataset.cardQuantityChange)));
  input.dispatchEvent(new Event('change', { bubbles: true }));
});

document.addEventListener('change', (event) => {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || !input.matches('.santa-rita-product-card__amount input')) return;
  const value = Number(input.value);
  input.value = String(Number.isFinite(value) ? Math.max(1, Math.floor(value)) : 1);
  input.closest('.santa-rita-product-card__amount').querySelector('[data-card-quantity-change="-1"]').disabled = Number(input.value) <= 1;
});

// Delegation also covers cards replaced by filtering or infinite scrolling.
document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !form.matches('.santa-rita-product-card__form')) return;
  event.preventDefault();
  if (form.dataset.addingToCart === 'true') return;

  const button = form.querySelector('button[type="submit"]');
  const status = form.querySelector('[data-cart-status]');
  if (!button || !status) return;
  const body = new FormData(form);
  if (!body.get('id')) {
    status.classList.remove('visually-hidden');
    status.dataset.error = 'true';
    status.textContent = 'Selecciona una presentación disponible.';
    return;
  }

  const originalMarkup = button.innerHTML;
  let added = false;
  const resetButton = () => {
    delete form.dataset.addingToCart;
    delete button.dataset.cartState;
    button.disabled = false;
    button.innerHTML = originalMarkup;
  };
  form.dataset.addingToCart = 'true';
  button.disabled = true;
  button.dataset.cartState = 'loading';
  const buttonLabel = button.querySelector('.santa-rita-product-card__button-label') || button;
  buttonLabel.textContent = 'Agregando…';
  form.setAttribute('aria-busy', 'true');
  status.textContent = '';
  status.classList.add('visually-hidden');
  delete status.dataset.error;

  const sections = [...new Set(Array.from(document.querySelectorAll('cart-items-component'),
    (item) => item.dataset.sectionId).filter(Boolean))].slice(0, 5);
  if (sections.length) body.set('sections', sections.join(','));
  body.set('sections_url', window.location.pathname);

  try {
    const response = await fetch(Theme.routes.cart_add_url, {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body,
    });
    const result = await response.json();
    if (!response.ok || result.status) {
      throw new Error(typeof result.description === 'string' ? result.description : 'No se pudo agregar el producto. Inténtalo nuevamente.');
    }
    added = true;
    button.dataset.cartState = 'added';
    button.innerHTML = '<svg class="santa-rita-cart-check" viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true"><path d="m5 12 4 4L19 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="santa-rita-product-card__button-label">Agregado</span>';
    status.textContent = 'Producto agregado al carrito.';
    document.dispatchEvent(new CartAddEvent(result, String(body.get('id')), {
      source: 'product-form-component',
      itemCount: Number(body.get('quantity')) || 1,
      productId: form.dataset.wshProductId,
      sections: result.sections,
      skipCartDrawer: true,
    }));
    // Card additions always open the minicart, regardless of the theme's auto-open setting.
    document.querySelector('cart-drawer-component')?.open();
  } catch (error) {
    status.classList.remove('visually-hidden');
    status.dataset.error = 'true';
    status.textContent = error instanceof TypeError
      ? 'No pudimos confirmar la operación. Revisa tu carrito antes de volver a intentarlo.'
      : error.message || 'No se pudo agregar el producto. Inténtalo nuevamente.';
  } finally {
    form.removeAttribute('aria-busy');
    if (added) {
      window.setTimeout(() => {
        resetButton();
        status.textContent = '';
      }, 2400);
    } else {
      resetButton();
    }
  }
});

// Keep PLP, PDP, and sticky-bar discount badges in sync with live WPD employee prices.
const parsePriceDigits = (text) => {
  const digits = String(text || '').replace(/[^\d]/g, '');
  return digits ? Number(digits) : 0;
};

const extractLiveDiscountPercent = (priceEl) => {
  const strikeEl = priceEl.querySelector('s, del, .wcp-original-price, [style*="line-through"]');
  if (strikeEl) {
    const comparePrice = parsePriceDigits(strikeEl.textContent);
    const clone = priceEl.cloneNode(true);
    if (clone instanceof Element) {
      clone.querySelectorAll('s, del, .wcp-original-price, [style*="line-through"]').forEach((node) => node.remove());
      const activePrice = parsePriceDigits(clone.textContent);
      if (comparePrice > activePrice && activePrice > 0) {
        return Math.floor(((comparePrice - activePrice) * 100) / comparePrice);
      }
    }
    return 0;
  }

  // Fallback for standard retail compare-at sibling (when WPD hasn't replaced innerHTML)
  const container = priceEl.parentElement;
  const siblingCompare = container?.querySelector('.sr-wsh-compare-price');
  if (siblingCompare && window.getComputedStyle(siblingCompare).display !== 'none') {
    const comparePrice = parsePriceDigits(siblingCompare.textContent);
    const activePrice = parsePriceDigits(priceEl.textContent);
    if (comparePrice > activePrice && activePrice > 0) {
      return Math.floor(((comparePrice - activePrice) * 100) / comparePrice);
    }
  }

  return 0;
};

const syncDiscountBadges = () => {
  // 1. PLP product cards
  document.querySelectorAll('.santa-rita-product-card').forEach((card) => {
    card.querySelectorAll('.santa-rita-product-card__quantity-price.sr-wsh-price[data-wpd-variant-id]').forEach((priceEl) => {
      const variantId = priceEl.getAttribute('data-wpd-variant-id');
      if (!variantId) return;
      const badge = card.querySelector(`[data-sr-card-discount="${variantId}"]`);
      if (!(badge instanceof HTMLElement)) return;

      const percent = extractLiveDiscountPercent(priceEl);
      if (percent > 0) {
        const nextText = `-${percent}%`;
        if (badge.textContent !== nextText) badge.textContent = nextText;
        badge.classList.add('santa-rita-product-card__badge--discount');
        badge.classList.remove('santa-rita-product-card__badge--blank');
      } else {
        if (badge.textContent !== '') badge.textContent = '';
        badge.classList.remove('santa-rita-product-card__badge--discount');
        badge.classList.add('santa-rita-product-card__badge--blank');
      }
    });
  });

  // 2. PDP hero + mobile sticky bar
  document.querySelectorAll('.santa-rita-product-hero').forEach((hero) => {
    const selectedVariantId =
      hero.getAttribute('data-wsh-selected-variant-id') ||
      hero.querySelector('input[ref="variantId"]')?.getAttribute('value') ||
      '';
    const stickyBar =
      (hero.nextElementSibling?.matches('santa-rita-mobile-sticky-bar') ? hero.nextElementSibling : null) ||
      document.querySelector('santa-rita-mobile-sticky-bar');

    const presentationPrices = hero.querySelectorAll('.santa-rita-product-hero__presentation-price.sr-wsh-price[data-wpd-variant-id]');
    const heroPriceElements =
      presentationPrices.length > 0
        ? presentationPrices
        : hero.querySelectorAll('.santa-rita-product-hero__price-panel .sr-wsh-price[data-wpd-variant-id]');

    heroPriceElements.forEach((priceEl) => {
      const variantId = priceEl.getAttribute('data-wpd-variant-id');
      if (!variantId) return;
      const percent = extractLiveDiscountPercent(priceEl);

      const heroBadge = hero.querySelector(`[data-sr-product-discount="${variantId}"]`);
      if (heroBadge instanceof HTMLElement) {
        if (percent > 0) {
          const nextText = `-${percent}%`;
          if (heroBadge.textContent !== nextText) heroBadge.textContent = nextText;
          heroBadge.dataset.srDiscountEmpty = 'false';
          heroBadge.hidden = variantId !== selectedVariantId;
        } else {
          if (heroBadge.textContent !== '') heroBadge.textContent = '';
          heroBadge.dataset.srDiscountEmpty = 'true';
          heroBadge.hidden = true;
        }
      }

      const stickyBadge = stickyBar?.querySelector(`[data-sr-sticky-discount="${variantId}"]`);
      if (stickyBadge instanceof HTMLElement) {
        if (percent > 0) {
          const nextText = `-${percent}%`;
          if (stickyBadge.textContent !== nextText) stickyBadge.textContent = nextText;
          stickyBadge.hidden = false;
        } else {
          if (stickyBadge.textContent !== '') stickyBadge.textContent = '';
          stickyBadge.hidden = true;
        }
      }
    });
  });
};

let discountSyncScheduled = false;
const scheduleDiscountSync = () => {
  if (discountSyncScheduled) return;
  discountSyncScheduled = true;
  requestAnimationFrame(() => {
    discountSyncScheduled = false;
    syncDiscountBadges();
  });
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', scheduleDiscountSync, { once: true });
} else {
  scheduleDiscountSync();
}

const discountObserver = new MutationObserver((mutations) => {
  for (const mutation of mutations) {
    const target = mutation.target instanceof Element ? mutation.target : mutation.target.parentElement;
    if (
      target?.closest('.sr-wsh-price, .santa-rita-product-card, .santa-rita-product-hero') ||
      mutation.addedNodes.length > 0
    ) {
      scheduleDiscountSync();
      return;
    }
  }
});

discountObserver.observe(document.body, {
  childList: true,
  subtree: true,
  characterData: true,
});
