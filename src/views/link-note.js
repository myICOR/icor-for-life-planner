/* ICOR Planner: Link a note. */
import { Setting, Modal } from '../obsidian.js';
import { inkFooter, markInkPlugin } from './cards.js';

/* ========================================================================== *
 * Link a note - the one editor for an item's plan-owned `linked_note`
 *
 * A field, a Clear and a Save, in the shape RenameHabitModal already has. No
 * note picker: the value is a wikilink the vault resolves the way it resolves
 * every other one, and a name that matches nothing yet is a legitimate thing
 * to write (the note may be made next). "Open" on the card menu is where an
 * unresolvable name is noticed, and it says so there.
 * ========================================================================== */

class LinkNoteModal extends Modal {
  /**
   * @param {import('obsidian').App} app
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   * @param {import('../model/completion.js').BoardItem} item
   * @param {() => void} [onDone]
   */
  constructor(app, plugin, item, onDone) {
    super(app);
    this.plugin = plugin;
    this.item = item;
    this.onDone = typeof onDone === 'function' ? onDone : null;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.addClass('iplan-habit-modal');
    contentEl.addClass('iplan-settings');
    markInkPlugin(contentEl, this.plugin.manifest.id);
    // The field starts from the whole stored target, folders and all: a
    // person who typed a path to disambiguate must not lose it by opening
    // the editor and pressing Save.
    const state = { name: this.item.linkedNoteTarget || '' };
    /** @type {HTMLInputElement | null} */
    let input = null;
    const kicker = contentEl.createDiv({ cls: 'iplan-kicker ik-meta' });
    kicker.createSpan({ text: 'Link a note' });
    contentEl.createEl('h2', { cls: 'iplan-event-modal-title', text: this.item.title });
    new Setting(contentEl)
      .setName('Linked note')
      .setDesc('The note this task is for, usually a project or a key element. A name or a [[wikilink]]. Sync never changes it.')
      .addText((t) => {
        input = t.inputEl;
        t.setValue(state.name).onChange((v) => { state.name = v; });
        t.inputEl.setAttribute('aria-label', 'Linked note');
        t.inputEl.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          void this.submit(state.name);
        });
      });
    const error = contentEl.createDiv({ cls: 'iplan-routine-modal-error', attr: { 'aria-live': 'polite' } });
    this.errorEl = error;
    const actions = new Setting(contentEl);
    actions.addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()));
    actions.addButton((b) => b.setButtonText('Clear').onClick(() => this.submit('')));
    actions.addButton((b) => b.setButtonText('Save').setCta().onClick(() => this.submit(state.name)));
    inkFooter(actions);
    if (input) window.setTimeout(() => { input.focus(); input.select(); }, 0);
  }
  /** @param {string} raw */
  async submit(raw) {
    try {
      await this.plugin.setItemLinkedNote(this.item.path, raw);
      this.close();
      if (this.onDone) this.onDone();
    } catch (e) {
      const err = /** @type {Error} */ (e);
      if (this.errorEl) this.errorEl.setText(`Could not save: ${(err && err.message) || err}`);
    }
  }
  onClose() { this.contentEl.empty(); }
}

export { LinkNoteModal };
