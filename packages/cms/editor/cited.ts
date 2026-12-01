import { LOOK } from './look.ts';

const LINK_FIELD = 'link-url';

const UPLOADS_ADDED = 'upload-drop:added';

export function citedPreviews(form: HTMLFormElement, endpoint: string): void {
  if (endpoint === '') return;
  for (const slot of form.querySelectorAll<HTMLElement>('[data-cited-for]')) {
    const input = document.getElementById(slot.dataset['citedFor'] ?? '');
    if (input instanceof HTMLInputElement) watch(form, endpoint, slot, input);
  }
}

function watch(
  form: HTMLFormElement,
  endpoint: string,
  slot: HTMLElement,
  input: HTMLInputElement,
): void {
  let asked = input.value.trim();
  const typed = new Map<string, string>();

  slot.addEventListener('input', (event) => {
    const field = event.target;
    if (!isTextField(field)) return;
    if (field.value.trim() === '') typed.delete(field.name);
    else typed.set(field.name, field.value);
  });

  function swapIn(html: string): void {
    slot.innerHTML = html;
    for (const [name, value] of typed) {
      const field = slot.querySelector(`[name="${CSS.escape(name)}"]`);
      if (!isTextField(field)) continue;
      field.value = value;
      showPicture(slot, field);
    }
    slot.dispatchEvent(new Event(UPLOADS_ADDED, { bubbles: true }));
  }

  async function read(): Promise<void> {
    const address = input.value.trim();
    if (address === asked) return;
    asked = address;
    if (address === '' || !input.checkValidity()) {
      slot.replaceChildren();
      return;
    }
    const reading = line('Reading the page…', LOOK.status);
    slot.prepend(reading);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        body: new URLSearchParams({
          csrf_token: csrfToken(form),
          url: address,
          property: propertyOf(form, slot, input),
          fields: slot.dataset['citedFields'] ?? '',
        }),
      });
      if (asked !== address) return;
      if (!response.ok) throw new Error(String(response.status));
      swapIn(await response.text());
    } catch {
      if (asked === address) {
        slot.replaceChildren(line('The page could not be read just now.', LOOK.statusError));
      }
    } finally {
      reading.remove();
    }
  }

  input.addEventListener('change', () => void read());
  input.addEventListener('paste', () => {
    setTimeout(() => void read(), 0);
  });
  if (input.name === LINK_FIELD) {
    for (const verb of form.querySelectorAll<HTMLInputElement>('input[name="link-verb"]')) {
      verb.addEventListener('change', () => {
        asked = '';
        void read();
      });
    }
  }
}

function isTextField(field: unknown): field is HTMLInputElement | HTMLTextAreaElement {
  return (
    (field instanceof HTMLInputElement && field.type !== 'checkbox' && field.type !== 'hidden') ||
    field instanceof HTMLTextAreaElement
  );
}

function showPicture(slot: HTMLElement, field: HTMLInputElement | HTMLTextAreaElement): void {
  const control = slot.querySelector(`[data-upload-target="${CSS.escape(field.id)}"]`);
  const picture = document.getElementById(control?.getAttribute('data-upload-preview') ?? '');
  if (!(picture instanceof HTMLImageElement)) return;
  picture.src = field.value;
  picture.removeAttribute('width');
  picture.removeAttribute('height');
  picture.hidden = false;
}

function propertyOf(form: HTMLFormElement, slot: HTMLElement, input: HTMLInputElement): string {
  if (input.name !== LINK_FIELD) return slot.dataset['citedProperty'] ?? input.name;
  const verb = form.querySelector<HTMLInputElement>('input[name="link-verb"]:checked');
  return verb?.value ?? slot.dataset['citedProperty'] ?? '';
}

function csrfToken(form: HTMLFormElement): string {
  const field = form.elements.namedItem('csrf_token');
  return field instanceof HTMLInputElement ? field.value : '';
}

function line(text: string, className: string): HTMLElement {
  const element = document.createElement('p');
  element.className = className;
  element.setAttribute('role', 'status');
  element.textContent = text;
  return element;
}
