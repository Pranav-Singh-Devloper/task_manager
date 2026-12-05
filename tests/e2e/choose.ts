import { expect, type Locator } from '@playwright/test';

/**
 * Picks a choice in one of the app's dropdowns (components/ui/select.tsx) the way a person does: open it, click the
 * choice. A string is the choice's stored value; { label } is the words shown. Returns whether the choice changed.
 */
export async function choose(
  select: Locator,
  choice: string | { label: string },
): Promise<boolean> {
  await select.click();
  const list = select.page().getByRole('listbox');
  const option =
    typeof choice === 'string'
      ? list.locator(`[role="option"][data-value="${choice}"]`)
      : list.getByRole('option', { name: choice.label, exact: true });
  // Picking the choice already made changes nothing, as for a person; say so to the caller.
  const already = (await option.getAttribute('data-state')) === 'checked';
  await option.click();
  await expect(list).toBeHidden();
  return !already;
}

/** The words of every choice in a dropdown: opens it, reads them, and closes it again. */
export async function choicesOf(select: Locator): Promise<string[]> {
  await select.click();
  const list = select.page().getByRole('listbox');
  await expect(list).toBeVisible();
  const words = (await list.getByRole('option').allTextContents()).map((w) => w.trim());
  await select.page().keyboard.press('Escape');
  await expect(list).toBeHidden();
  return words;
}
