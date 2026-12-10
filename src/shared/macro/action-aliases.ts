// The names Access's text format (SaveAsText, DoCmd) gives its actions where the macro designer and its XML say another: measured with LoadFromText in
// Access 365 (hidden, 2026-12-08: « Maximize » is accepted, « MaximizeWindow » refused). Ours are the designer's.
export const ACTION_ALIASES: Record<string, string> = {
  Maximize: 'MaximizeWindow', Minimize: 'MinimizeWindow', Restore: 'RestoreWindow', MoveSize: 'MoveAndSizeWindow', Hourglass: 'DisplayHourglassPointer',
  FindNext: 'FindNextRecord', Close: 'CloseWindow', Save: 'SaveObject', Rename: 'RenameObject', QuitAccess: 'Quit', MsgBox: 'MessageBox',
  SendObject: 'EMailDatabaseObject', OutputTo: 'ExportWithFormatting', TransferSpreadsheet: 'ImportExportSpreadsheet', TransferText: 'ImportExportText',
};
