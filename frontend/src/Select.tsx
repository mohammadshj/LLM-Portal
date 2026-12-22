import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type SelectHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import "./select.css";

type SelectProps = Pick<
  SelectHTMLAttributes<HTMLSelectElement>,
  | "children"
  | "className"
  | "id"
  | "name"
  | "form"
  | "dir"
  | "required"
  | "disabled"
  | "autoComplete"
  | "onChange"
  | "onInvalid"
  | "aria-label"
  | "aria-labelledby"
  | "aria-describedby"
  | "aria-invalid"
> & {
  value?: string | number;
  defaultValue?: string | number;
  placeholder?: string;
  caption?: string;
};

function optionsOf(select: HTMLSelectElement) {
  return Array.from(select.options, (option) => ({
    label: option.label,
    value: option.value,
    disabled: option.matches(":disabled"),
    hidden: option.hidden,
  }));
}

function normalize(text: string) {
  return text
    .trim()
    .toLocaleLowerCase()
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x6f0));
}

// The popover lives in the browser's top layer, even inside a modal dialog.
// Track the anchor during scrolling, resizing and animated layout changes.
function followAnchor(
  anchor: HTMLElement,
  list: HTMLElement,
  close: () => void,
) {
  let frame = 0;
  let previous = "";
  function update() {
    const rect = anchor.getBoundingClientRect();
    const viewport = window.visualViewport;
    const x = viewport?.offsetLeft ?? 0;
    const y = viewport?.offsetTop ?? 0;
    const width = viewport?.width ?? document.documentElement.clientWidth;
    const height = viewport?.height ?? document.documentElement.clientHeight;
    const geometry = [
      rect.x,
      rect.y,
      rect.width,
      rect.height,
      x,
      y,
      width,
      height,
      list.scrollHeight,
    ].join();
    if (geometry !== previous) {
      previous = geometry;
      const below = y + height - rect.bottom;
      const above = rect.top - y;
      const up = below < Math.min(300, list.scrollHeight + 1) && above > below;
      const side = up ? "top" : "bottom";
      anchor.dataset.side = list.dataset.side = side;
      const w = Math.min(rect.width, width);
      list.style.width = w + "px";
      list.style.left = Math.max(x, Math.min(rect.left, x + width - w)) + "px";
      list.style.maxHeight =
        Math.max(0, Math.min(300, (up ? above : below) - 4)) + "px";
      list.style.top = up ? "auto" : rect.bottom + "px";
      list.style.bottom = up
        ? document.documentElement.clientHeight - rect.top + "px"
        : "auto";
    }
    frame = requestAnimationFrame(update);
  }
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) close();
  });
  observer.observe(anchor);
  update();
  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
  };
}

export function Select({
  placeholder,
  children,
  defaultValue,
  ...props
}: SelectProps) {
  const initial =
    props.value === undefined
      ? (defaultValue ?? (placeholder !== undefined ? "" : undefined))
      : undefined;
  const items = (
    <>
      {placeholder !== undefined && (
        <option value="" disabled>
          {placeholder}
        </option>
      )}
      {children}
    </>
  );
  // Keep forms usable in older WebViews without the top layer API.
  if (typeof HTMLElement.prototype.showPopover !== "function") {
    const { caption, ...attributes } = props;
    return (
      <select
        {...attributes}
        aria-label={attributes["aria-label"] ?? caption}
        defaultValue={initial}
      >
        {items}
      </select>
    );
  }
  return (
    <PopoverSelect {...props} defaultValue={initial}>
      {items}
    </PopoverSelect>
  );
}

function PopoverSelect({
  children,
  className = "",
  caption,
  id,
  dir,
  disabled,
  required,
  value,
  defaultValue,
  onChange,
  onInvalid,
  name,
  form,
  autoComplete,
  ...aria
}: Omit<SelectProps, "placeholder">) {
  const uid = useId();
  const listId = uid + "-list";
  const trigger = useRef<HTMLButtonElement>(null);
  const native = useRef<HTMLSelectElement>(null);
  const list = useRef<HTMLSpanElement>(null);
  const search = useRef({ text: "", time: 0 });
  const [options, setOptions] = useState<ReturnType<typeof optionsOf>>([]);
  const [selected, setSelected] = useState(-1);
  const [active, setActive] = useState(-1);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const enabled = options.flatMap((o, i) =>
    o.disabled || o.hidden ? [] : [i],
  );
  const current = options[selected];
  const label = aria["aria-label"] ?? caption;

  // Read resolved labels, implicit values and browser defaults from the same
  // element that participates in validation, reset and FormData.
  useLayoutEffect(() => {
    const field = native.current!;
    setOptions(optionsOf(field));
    setSelected(field.selectedIndex);
    if (field.validity.valid) setInvalid(false);
    if (disabled || !field.length) setOpen(false);
  }, [children, value, defaultValue, disabled, required]);

  useLayoutEffect(() => {
    const field = native.current!;
    const owner = field.form;
    let pending: number;
    function reset(event: Event) {
      // A native reset button can run microtasks before the default action.
      window.clearTimeout(pending);
      pending = window.setTimeout(() => {
        if (event.defaultPrevented || !field.isConnected) return;
        if (value !== undefined) field.value = String(value);
        setSelected(field.selectedIndex);
        setInvalid(false);
        setOpen(false);
      });
    }
    owner?.addEventListener("reset", reset);
    return () => {
      window.clearTimeout(pending);
      owner?.removeEventListener("reset", reset);
    };
  }, [form, value]);

  useLayoutEffect(() => {
    if (!open) return;
    const button = trigger.current!;
    const menu = list.current!;
    const close = () => setOpen(false);
    function outside(event: PointerEvent) {
      if (
        !event.composedPath().includes(button) &&
        !event.composedPath().includes(menu)
      )
        close();
    }
    const style = getComputedStyle(button);
    const owner = button.labels?.[0];
    if (owner && !label && !aria["aria-labelledby"]) {
      owner.id ||= uid + "-label";
      menu.setAttribute("aria-labelledby", owner.id);
    }
    menu.dir = style.direction;
    menu.style.font = style.font;
    menu.dataset.keyboard = String(button.matches(":focus-visible"));
    menu.showPopover();
    const stop = followAnchor(button, menu, close);
    const row = menu.querySelector<HTMLElement>('[data-active="true"]');
    if (row)
      menu.scrollTop =
        row.offsetTop - (menu.clientHeight - row.offsetHeight) / 2;
    document.addEventListener("pointerdown", outside, true);
    return () => {
      stop();
      menu.hidePopover();
      document.removeEventListener("pointerdown", outside, true);
      search.current.text = "";
    };
  }, [open, uid, label, aria["aria-labelledby"]]);

  useLayoutEffect(() => {
    if (!open) return;
    if (!enabled.includes(active)) {
      setActive(enabled[0] ?? -1);
      return;
    }
    const menu = list.current!;
    const item = menu.children[active] as HTMLElement;
    const bottom = item.offsetTop + item.offsetHeight;
    if (item.offsetTop < menu.scrollTop) menu.scrollTop = item.offsetTop - 5;
    else if (bottom > menu.scrollTop + menu.clientHeight)
      menu.scrollTop = bottom - menu.clientHeight + 5;
  }, [open, active, options]);

  function show(index = enabled.includes(selected) ? selected : enabled[0]) {
    if (!options.length) return;
    const button = trigger.current!;
    button.focus({ preventScroll: true });
    // Keep options out of the implicit label's accessible name. A modal's
    // descendants are the only interactive elements while showModal is active.
    setHost(button.closest("dialog") ?? document.body);
    setActive(index ?? -1);
    setOpen(true);
  }

  function choose(index: number) {
    const field = native.current!;
    if (!enabled.includes(index) || field.matches(":disabled")) return;
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
    if (field.selectedIndex === index) return;
    field.selectedIndex = index;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function keyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey) return;
    if (list.current) list.current.dataset.keyboard = "true";
    const { key } = event;
    if (key === "Tab") {
      setOpen(false);
      return;
    }
    if (key === "Escape") {
      if (!open) return;
      event.stopPropagation();
      setOpen(false);
    } else if (key === "Enter" || key === " ") {
      if (!event.repeat) open ? choose(active) : show();
    } else if (key === "Home" || key === "End") {
      show(key === "Home" ? enabled[0] : enabled.at(-1));
    } else if (key === "ArrowDown" || key === "ArrowUp") {
      const down = key === "ArrowDown";
      if (!open) show();
      else {
        const next = enabled.indexOf(active) + (down ? 1 : -1);
        if (next >= 0 && next < enabled.length) setActive(enabled[next]);
      }
    } else if (key.length === 1 && !event.altKey) {
      const now = performance.now();
      const prev = now - search.current.time < 700 ? search.current.text : "";
      const letter = normalize(key);
      const text = prev === letter ? letter : prev + letter;
      search.current = { text, time: now };
      const start =
        enabled.indexOf(open ? active : selected) + (text.length === 1 ? 1 : 0);
      const match = [...enabled.slice(start), ...enabled.slice(0, start)].find(
        (i) => normalize(options[i].label).startsWith(text),
      );
      if (match !== undefined) show(match);
    } else return;
    event.preventDefault();
  }

  return (
    <span className={`select-field ${className}`} dir={dir}>
      <button
        {...aria}
        type="button"
        id={id ?? uid}
        ref={trigger}
        className="select-trigger"
        role="combobox"
        disabled={disabled}
        aria-label={label}
        aria-required={required}
        aria-invalid={invalid || aria["aria-invalid"]}
        aria-expanded={open}
        aria-controls={host ? listId : undefined}
        aria-activedescendant={
          open && active >= 0 ? listId + "-" + active : undefined
        }
        onKeyDown={keyDown}
        onClick={() => (open ? setOpen(false) : show())}
        onBlur={() => setOpen(false)}
      >
        {caption && <span className="select-caption">{caption}</span>}
        <span className="select-value" title={current?.label}>
          <bdi>{current?.label}</bdi>
        </span>
        <ChevronDown aria-hidden="true" className="select-chevron" />
      </button>
      <select
        className="select-native"
        aria-hidden="true"
        tabIndex={-1}
        ref={native}
        name={name}
        form={form}
        required={required}
        disabled={disabled}
        value={value}
        defaultValue={defaultValue}
        autoComplete={autoComplete}
        onChange={(event) => {
          if (value === undefined) setSelected(event.target.selectedIndex);
          setInvalid(false);
          onChange?.(event);
        }}
        onInvalid={(event) => {
          onInvalid?.(event);
          if (event.defaultPrevented) return;
          event.preventDefault();
          setInvalid(true);
          trigger.current?.focus();
        }}
      >
        {children}
      </select>
      {host &&
        createPortal(
          <span
            className="select-list"
            role="listbox"
            popover="manual"
            aria-hidden={!open}
            inert={!open}
            ref={list}
            id={listId}
            aria-label={label}
            aria-labelledby={aria["aria-labelledby"]}
            onMouseDown={(event) => event.preventDefault()}
          >
            {options.map((option, i) => (
              <span
                role="option"
                data-value={option.value}
                key={i}
                id={listId + "-" + i}
                hidden={option.hidden}
                title={option.label}
                aria-selected={selected === i}
                aria-disabled={option.disabled}
                data-active={active === i}
                onPointerMove={(event) => {
                  if (event.pointerType === "mouse" && !option.disabled) {
                    list.current!.dataset.keyboard = "false";
                    setActive(i);
                  }
                }}
                onClick={() => choose(i)}
              >
                <span className="select-value">
                  <bdi>{option.label}</bdi>
                </span>
                {selected === i && <Check aria-hidden="true" />}
              </span>
            ))}
          </span>,
          host,
        )}
    </span>
  );
}
