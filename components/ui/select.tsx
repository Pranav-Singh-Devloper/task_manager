'use client';

import * as RadixSelect from '@radix-ui/react-select';
import clsx from 'clsx';
import { CheckIcon, ChevronDownIcon } from '../icons';
import { fieldClasses } from './input';

export interface SelectOption {
  value: string;
  label: string;
}

interface SelectProps {
  id?: string;
  value?: string;
  defaultValue?: string;
  /** Called with the chosen value, in the same shape as a native select's change event. */
  onChange?: (e: { target: { value: string } }) => void;
  options: SelectOption[];
  /** Text for the empty choice. Omit when a value is always chosen. */
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  /** For a form that is submitted the ordinary way: a hidden native select carries the value. */
  name?: string;
  required?: boolean;
  'aria-describedby'?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-invalid'?: boolean | 'true' | 'false';
}

/** The empty choice; an empty string is not allowed as an item's value. */
const NONE = '__none__';
const toItem = (v: string) => (v === '' ? NONE : v);

/**
 * A dropdown in the app's own look (requested by the owner, 2026-12-05), in place of the browser's grey list. It is
 * still a proper listbox: a label points at it, it opens with Enter, Space or the arrow keys, typing a letter jumps to
 * a choice, Escape closes it, and a screen reader hears each choice.
 */
export function Select({
  id,
  value,
  defaultValue,
  onChange,
  options,
  placeholder,
  className,
  disabled,
  name,
  required,
  ...aria
}: SelectProps) {
  const items =
    placeholder !== undefined ? [{ value: '', label: placeholder }, ...options] : options;
  return (
    <RadixSelect.Root
      value={value === undefined ? undefined : toItem(value)}
      defaultValue={defaultValue === undefined ? undefined : toItem(defaultValue)}
      onValueChange={(v) => onChange?.({ target: { value: v === NONE ? '' : v } })}
      disabled={disabled}
      name={name}
      required={required}
    >
      <RadixSelect.Trigger
        id={id}
        {...aria}
        className={clsx(
          fieldClasses,
          'flex items-center justify-between gap-3 text-left data-[placeholder]:text-muted',
          className,
        )}
      >
        <span className="min-w-0 flex-1 break-words">
          <RadixSelect.Value placeholder={placeholder} />
        </span>
        <RadixSelect.Icon className="shrink-0">
          <ChevronDownIcon />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content
          position="popper"
          sideOffset={6}
          collisionPadding={12}
          className="select-pop z-50 max-h-[min(26rem,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] max-w-[min(32rem,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border-ui border-soft bg-surface shadow-lg"
        >
          <RadixSelect.ScrollUpButton className="flex h-7 items-center justify-center text-muted">
            <ChevronDownIcon className="rotate-180" />
          </RadixSelect.ScrollUpButton>
          <RadixSelect.Viewport className="p-1.5">
            {items.map((o) => (
              <RadixSelect.Item
                key={o.value || NONE}
                value={toItem(o.value)}
                data-value={o.value}
                className={clsx(
                  'relative flex min-h-tap cursor-pointer select-none items-center rounded-xl py-2 pl-10 pr-4 text-base outline-none transition-colors',
                  'data-[highlighted]:bg-accent-soft data-[state=checked]:font-semibold data-[disabled]:opacity-50',
                  o.value === '' && 'text-muted',
                )}
              >
                <RadixSelect.ItemIndicator className="absolute left-3 inline-flex text-accent">
                  <CheckIcon />
                </RadixSelect.ItemIndicator>
                <RadixSelect.ItemText>{o.label}</RadixSelect.ItemText>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
          <RadixSelect.ScrollDownButton className="flex h-7 items-center justify-center text-muted">
            <ChevronDownIcon />
          </RadixSelect.ScrollDownButton>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}
