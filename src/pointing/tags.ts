// The tag picker inside a ticket's details: built-in tags first, then the session's own. A click picks a tag, a click on the
// picked one clears it. "New tag" makes one (name and a colour) and puts it on this ticket. The host can delete a custom tag
// after a second click. Tag names are user text: they are drawn with `textContent` only.
import { LIMITS, TAG_COLORS, type PointingOp, type Tag, type TagColor } from '../../shared/pointing';
import { cleanLine } from '../../shared/pointing-csv';
import type { PointingView, ViewTask } from '../../shared/pointing-view';
import { Confirm, button, el, setText, syncChildren } from './dom';

export interface TagChoice {
  tag: Tag;
  picked: boolean;
  /** The host sees a delete button on a custom tag. */
  deletable: boolean;
}

/** Built-in tags first, then custom ones, each group in the order the server keeps. */
export function tagChoices(view: PointingView, task: ViewTask, canDelete: boolean): TagChoice[] {
  const ordered = [...view.tags.filter((t) => t.builtin), ...view.tags.filter((t) => !t.builtin)];
  return ordered.map((tag) => ({ tag, picked: task.tag === tag.id, deletable: canDelete && !tag.builtin }));
}

/** The colour after `c` in the swatch row (wraps), so tags made one after another differ. */
export function nextColor(c: TagColor | null): TagColor {
  if (c === null) return TAG_COLORS[0];
  return TAG_COLORS[(TAG_COLORS.indexOf(c) + 1) % TAG_COLORS.length];
}

export interface TagPickerDeps {
  act(op: PointingOp): void;
}

interface ChipEl {
  root: HTMLElement;
  pick: HTMLButtonElement;
  del: Confirm;
}

export class TagPicker {
  readonly root = el('div', 'pbTags');
  private list = el('div', 'pbTagList');
  private chips = new Map<string, ChipEl>();
  private form = el('form', 'pbTagForm');
  private name = el('input');
  private swatches = new Map<TagColor, HTMLButtonElement>();
  private color: TagColor = TAG_COLORS[0];
  private add = el('button', 'pbTagAdd', 'Add tag');
  private task: string | null = null;

  constructor(private deps: TagPickerDeps) {
    this.list.setAttribute('role', 'group');
    this.list.setAttribute('aria-label', 'Tags');
    this.name.placeholder = 'New tag';
    this.name.maxLength = LIMITS.tagName;
    this.name.setAttribute('aria-label', 'New tag name');
    this.add.type = 'submit';
    this.add.disabled = true;
    this.name.oninput = () => (this.add.disabled = cleanLine(this.name.value, LIMITS.tagName) === '');
    const colors = el('span', 'pbSwatches');
    colors.setAttribute('role', 'group');
    colors.setAttribute('aria-label', 'Tag colour');
    for (const c of TAG_COLORS) {
      const b = button('', () => this.setColor(c), `pbSwatch tagc-${c}`, c);
      b.title = c;
      this.swatches.set(c, b);
      colors.append(b);
    }
    this.setColor(this.color);
    // Enter in the name field adds the tag (and puts it on this ticket).
    this.form.onsubmit = (e) => {
      e.preventDefault();
      const name = cleanLine(this.name.value, LIMITS.tagName);
      if (name === '' || this.task === null) return;
      this.deps.act({ op: 'newTag', name, color: this.color, task: this.task });
      this.name.value = '';
      this.add.disabled = true;
      this.setColor(nextColor(this.color));
    };
    this.form.append(this.name, colors, this.add);
    this.root.append(this.list, this.form);
  }

  private setColor(c: TagColor) {
    this.color = c;
    for (const [k, b] of this.swatches) b.setAttribute('aria-pressed', String(k === c));
  }

  render(view: PointingView, task: ViewTask, canDelete: boolean) {
    this.task = task.id;
    const choices = tagChoices(view, task, canDelete);
    const nodes: HTMLElement[] = [];
    const live = new Set<string>();
    for (const c of choices) {
      live.add(c.tag.id);
      let chip = this.chips.get(c.tag.id);
      if (!chip) {
        const root = el('span', 'pbTagItem');
        const id = c.tag.id;
        const pick = button('', () => this.deps.act({ op: 'tag', task: this.task!, tag: this.chips.get(id)!.pick.getAttribute('aria-pressed') === 'true' ? null : id }));
        const del = new Confirm('✕', '', 'Delete tag', () => this.deps.act({ op: 'deleteTag', tag: id }), { className: 'pbSmall', ariaLabel: `Delete tag ${c.tag.name}` });
        root.append(pick, del.root);
        chip = { root, pick, del };
        this.chips.set(c.tag.id, chip);
      }
      chip.pick.className = `pbTagPick tagc-${c.tag.color}`;
      setText(chip.pick, c.tag.name);
      chip.pick.setAttribute('aria-pressed', String(c.picked));
      chip.pick.title = c.picked ? 'Click to clear this tag' : 'Click to tag this ticket';
      chip.del.hidden = !c.deletable;
      chip.del.text = `Delete the tag "${c.tag.name}"? It comes off every ticket.`;
      nodes.push(chip.root);
    }
    for (const [id, chip] of this.chips) {
      if (live.has(id)) continue;
      chip.del.cancel();
      this.chips.delete(id);
    }
    syncChildren(this.list, nodes);
  }
}
