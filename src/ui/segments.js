export function updateSegThumb(track) {
  const selected = track.querySelector(':scope > button.active');
  const thumb = track.querySelector(':scope > .seg-thumb');
  if (selected?.offsetWidth) {
    const padding = parseFloat(getComputedStyle(track).paddingLeft);
    thumb.style.width = selected.offsetWidth + 'px';
    thumb.style.transform = 'translateX(' + (selected.offsetLeft - padding) + 'px)';
  }
  track.classList.toggle('has-selection', !!selected);
}

export function observeSegment(track) {
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(() => updateSegThumb(track));
    observer.observe(track);
    track.querySelectorAll(':scope > button').forEach(button => observer.observe(button));
  }
}

export function initializeSegments() {
  for (const track of document.querySelectorAll('[data-segment-for]')) {
    const source = document.getElementById(track.dataset.segmentFor);
    const buttons = [...track.querySelectorAll('[data-value]')];

    function sync() {
      for (const button of buttons) {
        const selected = button.dataset.value === source.value;
        button.classList.toggle('active', selected);
        button.setAttribute('aria-pressed', String(selected));
        button.disabled = source.disabled;
      }
      updateSegThumb(track);
    }

    track.addEventListener('click', event => {
      const button = event.target.closest('[data-value]');
      if (!button || source.disabled || source.value === button.dataset.value) return;
      source.value = button.dataset.value;
      source.dispatchEvent(new Event('change', {bubbles:true}));
    });
    source.addEventListener('change', sync);
    new MutationObserver(sync).observe(source, {attributes:true, attributeFilter:['disabled']});
    observeSegment(track);
    sync();
  }
}
