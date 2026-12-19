import { FuzzySuggestModal, Notice, TFile } from "obsidian";
import ExcalidrawView from "../../view/ExcalidrawView";
import ExcalidrawPlugin from "../../core/main";
import { InsertPDFModal } from "./InsertPDFModal";

/**
 * Study tools (Ethan fork): one-tap PDF auto-import.
 * Lets Ethan pick a PDF, then imports every page with the saved default
 * import settings, stacked vertically, with pages locked on the canvas.
 * Does not change any saved settings.
 */
export class StudyPDFAutoImportPicker extends FuzzySuggestModal<TFile> {
  constructor(
    private plugin: ExcalidrawPlugin,
    private view: ExcalidrawView,
  ) {
    super(plugin.app);
    this.setPlaceholder("Pick a PDF to auto-import");
  }

  getItems(): TFile[] {
    const folder = this.view.file?.parent?.path;
    const pdfs = this.app.vault
      .getFiles()
      .filter((f) => f.extension.toLowerCase() === "pdf");
    // PDFs next to the drawing first (e.g. the Assembly folder), then the rest.
    return pdfs.sort((a, b) => {
      const an = folder && a.parent?.path === folder ? 0 : 1;
      const bn = folder && b.parent?.path === folder ? 0 : 1;
      return an - bn || a.path.localeCompare(b.path);
    });
  }

  getItemText(file: TFile): string {
    return file.path;
  }

  onChooseItem(file: TFile): void {
    const modal = new InsertPDFModal(this.plugin, this.view);
    void modal.autoImport(file);
  }
}

export function openStudyPDFAutoImport(
  plugin: ExcalidrawPlugin,
  view: ExcalidrawView,
) {
  const pdfs = plugin.app.vault
    .getFiles()
    .filter((f) => f.extension.toLowerCase() === "pdf");
  if (pdfs.length === 0) {
    new Notice("No PDF files found in this vault.");
    return;
  }
  new StudyPDFAutoImportPicker(plugin, view).open();
}
