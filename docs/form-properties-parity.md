# Properties and events of forms and controls: Access and BaseCraft

Generated from Microsoft Access (the Properties collection of a new form with one control of each kind, in design view, hidden Access, French region) and from the catalogue of BaseCraft (`src/shared/design/properties.ts`).
The table says, for each Access property: whether BaseCraft had it (**had**), whether this batch added it (**added**), whether it was already there under another name (**as X**), or why it is left out.
The defaults are those the measured form reported. Events are the properties whose name starts with `On`, `Before` or `After`; the second property of an embedded macro (`...EmMacro`) is not listed, it is the event property itself.

## Form

| Access property | Access default | BaseCraft | Note |
|---|---|---|---|
| RecordSource |  | had |  |
| Caption |  | had |  |
| PopUp | False | had |  |
| Modal | False | had |  |
| DisplayOnSharePointSite | 1 | left out | window and view details of the document windows of Access (BaseCraft forms are tabs); not carried |
| DefaultView | 0 | had |  |
| ViewsAllowed | 0 | as AllowFormView |  |
| AllowFormView | True | had |  |
| AllowDatasheetView | True | had |  |
| AllowPivotTableView | False | left out | PivotTable and PivotChart views were dropped; picture palettes are not used |
| AllowPivotChartView | False | left out | PivotTable and PivotChart views were dropped; picture palettes are not used |
| AllowLayoutView | True | had |  |
| AllowZooming | True | left out | window and view details of the document windows of Access (BaseCraft forms are tabs); not carried |
| PictureType | 0 | had |  |
| Picture | (aucun) | had |  |
| PictureTiling | False | had |  |
| PictureAlignment | 2 | had |  |
| PictureSizeMode | 0 | had |  |
| AutoCenter | False | had |  |
| AutoResize | True | had |  |
| ZoomResizesWindow | False | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| FitToScreen | True | catalogue only | read and carried by the import; BaseCraft forms are tabs, no run-time effect |
| BorderStyle | 2 | had |  |
| RecordSelectors | True | had |  |
| NavigationButtons | True | had |  |
| NavigationCaption |  | carried | the text before the record number of the navigation bar |
| DividingLines | False | carried | a line between the records of Continuous Forms |
| ScrollBars | 3 | had |  |
| ControlBox | True | had |  |
| CloseButton | True | had |  |
| MinButton | True | as MinMaxButtons |  |
| MaxButton | True | as MinMaxButtons |  |
| MinMaxButtons | 3 | had |  |
| Moveable | False | catalogue only | read and carried by the import; BaseCraft forms are tabs, no run-time effect |
| SplitFormSize | 0 | left out | no split form view |
| SplitFormOrientation | 0 | left out | no split form view |
| SplitFormSplitterBar | True | left out | no split form view |
| SplitFormDatasheet | 0 | left out | no split form view |
| SplitFormPrinting | 0 | left out | no split form view |
| SaveSplitterBarPosition | True | left out | no split form view |
| SubdatasheetExpanded | False | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| SubdatasheetHeight | 0 | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| GridX | 10 | had |  |
| GridY | 10 | had |  |
| LayoutForPrint | False | left out | print set-up of the form: printing follows the printer dialog |
| Orientation | 0 | left out | print set-up of the form: printing follows the printer dialog |
| RecordsetType | 0 | added | new in this batch |
| FetchDefaults | True | left out | locking and data-engine settings of the engines of Access: SQLite has its own |
| Filter |  | added | new in this batch |
| FilterOn | False | left out | run-time state of the form (the filter applied, the sort on): set by code (Python filter_on, order_by_on) and by the ribbon, not saved |
| FilterOnLoad | False | added | new in this batch |
| OrderBy |  | had |  |
| OrderByOn | False | left out | run-time state of the form (the filter applied, the sort on): set by code (Python filter_on, order_by_on) and by the ribbon, not saved |
| OrderByOnLoad | True | added | new in this batch |
| WaitForPostProcessing | False | left out | locking and data-engine settings of the engines of Access: SQLite has its own |
| DataEntry | False | had |  |
| AllowAdditions | True | had |  |
| AllowDeletions | True | had |  |
| AllowEdits | True | had |  |
| AllowFilters | True | had |  |
| OnCurrent |  | had |  |
| OnLoad |  | had |  |
| OnClick |  | had |  |
| AfterUpdate |  | had |  |
| BeforeUpdate |  | had |  |
| BeforeInsert |  | had |  |
| AfterInsert |  | had |  |
| BeforeDelConfirm |  | had |  |
| OnDelete |  | had |  |
| AfterDelConfirm |  | had |  |
| OnDirty |  | had |  |
| OnGotFocus |  | had |  |
| OnLostFocus |  | added | new in this batch |
| OnDblClick |  | had |  |
| OnMouseDown |  | added | new in this batch |
| OnMouseUp |  | added | new in this batch |
| OnMouseMove |  | added | new in this batch |
| OnKeyUp |  | added | new in this batch |
| OnKeyDown |  | added | new in this batch |
| OnKeyPress |  | added | new in this batch |
| OnUndo |  | added | new in this batch |
| OnOpen |  | had |  |
| OnClose |  | had |  |
| OnResize |  | added | new in this batch |
| OnActivate |  | added | new in this batch |
| OnDeactivate |  | added | new in this batch |
| OnUnload |  | added | new in this batch |
| OnError |  | added | new in this batch |
| OnMouseWheel |  | added | new in this batch |
| OnFilter |  | carried | raised before Filter By Form or Advanced Filter/Sort opens; Cancel stops it (filter_type 0 or 1) |
| OnApplyFilter |  | added | new in this batch |
| OnTimer |  | added | new in this batch |
| TimerInterval | 0 | added | new in this batch |
| OnSelectionChange |  | left out | not carried yet: no run-time behaviour for it here (see the batch report) |
| BeforeRender |  | left out | events of the PivotChart and web-based views of Access, which BaseCraft does not have |
| AfterFinalRender |  | left out | events of the PivotChart and web-based views of Access, which BaseCraft does not have |
| AfterRender |  | left out | events of the PivotChart and web-based views of Access, which BaseCraft does not have |
| AfterLayout |  | left out | events of the PivotChart and web-based views of Access, which BaseCraft does not have |
| OnConnect |  | left out | events of the PivotChart and web-based views of Access, which BaseCraft does not have |
| OnDisconnect |  | left out | events of the PivotChart and web-based views of Access, which BaseCraft does not have |
| BeforeQuery |  | left out | events of the PivotChart and web-based views of Access, which BaseCraft does not have |
| OnQuery |  | left out | events of the PivotChart and web-based views of Access, which BaseCraft does not have |
| OnDataChange |  | left out | events of the PivotChart and web-based views of Access, which BaseCraft does not have |
| OnDataSetChange |  | left out | events of the PivotChart and web-based views of Access, which BaseCraft does not have |
| OnCmdExecute |  | left out | events of the PivotChart and web-based views of Access, which BaseCraft does not have |
| OnCmdBeforeExecute |  | left out | events of the PivotChart and web-based views of Access, which BaseCraft does not have |
| OnCmdEnabled |  | left out | events of the PivotChart and web-based views of Access, which BaseCraft does not have |
| OnCmdChecked |  | left out | events of the PivotChart and web-based views of Access, which BaseCraft does not have |
| OnViewChange |  | left out | events of the PivotChart and web-based views of Access, which BaseCraft does not have |
| OnPivotTableChange |  | left out | PivotTable and PivotChart views were dropped; picture palettes are not used |
| BeforeScreenTip |  | left out | not carried yet (no equivalent behaviour here) |
| Cycle | 0 | had |  |
| RecordLocks | 0 | left out | locking and data-engine settings of the engines of Access: SQLite has its own |
| RibbonName |  | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| Toolbar |  | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| ShortcutMenu | True | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| MenuBar |  | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| ShortcutMenuBar |  | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| HelpFile |  | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| HelpContextId | 0 | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| HasModule | False | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| UseDefaultPaperSize | False | left out | print set-up of the form: printing follows the printer dialog |
| FastLaserPrinting | True | left out | print set-up of the form: printing follows the printer dialog |
| Tag |  | had |  |
| PaletteSource | (Par défaut) | left out | PivotTable and PivotChart views were dropped; picture palettes are not used |
| KeyPreview | False | added | new in this batch |
| AllowEditing | True | as AllowEdits |  |
| DefaultEditing | 2 | left out | window and view details of the document windows of Access (BaseCraft forms are tabs); not carried |
| AllowUpdating | 0 | left out | window and view details of the document windows of Access (BaseCraft forms are tabs); not carried |
| RowHeight | -1 | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| DatasheetFontName | Aptos | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| DatasheetFontHeight | 11 | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| DatasheetFontWeight | 400 | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| DatasheetFontItalic | False | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| DatasheetFontUnderline | False | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| DatasheetGridlinesBehavior | 3 | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| DatasheetGridlinesColor | 15263976 | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| DatasheetCellsEffect | 0 | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| DatasheetForeColor | 0 | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| ShowGrid | True | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| DatasheetBackColor | 16777215 | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| DatasheetAlternateBackColor | 15921906 | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| BackThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderThemeColorIndex | 3 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| ThemeFontIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| ForeThemeColorIndex | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| ForeTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| ForeShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| AlternateBackThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| AlternateBackTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| AlternateBackShade | 95 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| DatasheetBorderLineStyle | 1 | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| HorizontalDatasheetGridlineStyle | 1 | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| VerticalDatasheetGridlineStyle | 1 | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| DatasheetColumnHeaderUnderlineStyle | 1 | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| Hwnd | 84679068 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Count | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| LogicalPageWidth | 11186 | left out | print set-up of the form: printing follows the printer dialog |
| Visible | True | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Painting | True | left out | PivotTable and PivotChart views were dropped; picture palettes are not used |
| PrtMip | 104 1 0 0 104 1 0 0 104 1 0... | left out | print set-up of the form: printing follows the printer dialog |
| PrtDevMode | 0 0 0 0 0 0 0 0 208 230 113... | left out | print set-up of the form: printing follows the printer dialog |
| PrtDevNames | 8 0 36 0 73 0 1 0 0 0 0 0 0... | left out | print set-up of the form: printing follows the printer dialog |
| FrozenColumns | 1 | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| Name | Formulaire1 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| PaintPalette |  | left out | PivotTable and PivotChart views were dropped; picture palettes are not used |
| OpenArgs |  | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| WindowWidth | 16402 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| WindowHeight | 9090 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| CurrentView | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| CurrentSectionTop |  | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| CurrentSectionLeft |  | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| SelLeft |  | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| SelTop |  | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| SelWidth |  | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| SelHeight |  | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| PictureData |  | left out | PivotTable and PivotChart views were dropped; picture palettes are not used |
| InsideHeight | 8835 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| InsideWidth | 16148 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| PicturePalette |  | left out | PivotTable and PivotChart views were dropped; picture palettes are not used |
| AllowDesignChanges | True | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| WindowTop | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| WindowLeft | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ImageData |  | left out | PivotTable and PivotChart views were dropped; picture palettes are not used |
| ThemeName |  | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| PrtDevModeW | 0 0 0 0 0 0 0 0 0 0 0 0 0 0... | left out | print set-up of the form: printing follows the printer dialog |
| PrtDevNamesW | 4 0 32 0 69 0 1 0 0 0 0 0 0... | left out | print set-up of the form: printing follows the printer dialog |
| DatasheetGridlinesThemeColorIndex | 3 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| DatasheetGridlinesTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| DatasheetGridlinesShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| DatasheetForeThemeColorIndex | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| DatasheetForeTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| DatasheetForeShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| DatasheetBackThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| DatasheetBackTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| DatasheetBackShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| Width | 6994 | had |  |
| Zoom | 100 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |

## Section (Detail)

| Access property | Access default | BaseCraft | Note |
|---|---|---|---|
| EventProcPrefix | Détail | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Name | Détail | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Visible | True | had |  |
| Height | 5952 | had |  |
| BackColor | 16777215 | had |  |
| AlternateBackColor | 15921906 | had |  |
| AlternateBackThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| AlternateBackTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| AlternateBackShade | 95 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| SpecialEffect | 0 | left out | does not apply to this kind of control here (reports print grow and shrink on text boxes, a link belongs to the subform) |
| AutoHeight | True | left out | does not apply to this kind of control here (reports print grow and shrink on text boxes, a link belongs to the subform) |
| CanGrow | False | had |  |
| CanShrink | False | had |  |
| DisplayWhen | 0 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| KeepTogether | False | had |  |
| ForceNewPage | 0 | had |  |
| NewRowOrCol | 0 | had |  |
| OnClick |  | left out | only the controls that take a click have these events here (a section, a line or a bare rectangle has none) |
| OnDblClick |  | left out | only the controls that take a click have these events here (a section, a line or a bare rectangle has none) |
| OnMouseDown |  | left out | only the controls that take a click have these events here (a section, a line or a bare rectangle has none) |
| OnMouseUp |  | left out | only the controls that take a click have these events here (a section, a line or a bare rectangle has none) |
| OnMouseMove |  | left out | only the controls that take a click have these events here (a section, a line or a bare rectangle has none) |
| OnPaint |  | left out | only the controls that take a click have these events here (a section, a line or a bare rectangle has none) |
| Tag |  | had |  |
| HasContinued | False | left out | does not apply to this kind of control here (reports print grow and shrink on text boxes, a link belongs to the subform) |
| WillContinue | False | left out | does not apply to this kind of control here (reports print grow and shrink on text boxes, a link belongs to the subform) |
| InSelection | False | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| BackThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |

## Text box

| Access property | Access default | BaseCraft | Note |
|---|---|---|---|
| EventProcPrefix | Texte17 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Name | Texte17 | had |  |
| ControlType | 109 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| LabelName |  | had |  |
| ControlSource |  | had |  |
| Format |  | had |  |
| DecimalPlaces | 255 | had |  |
| Visible | True | had |  |
| TextFormat | 0 | had |  |
| DatasheetCaption |  | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| ShowDatePicker | 1 | had |  |
| Width | 1500 | had |  |
| Height | 400 | had |  |
| Top | 100 | had |  |
| Left | 1200 | had |  |
| BackStyle | 1 | had |  |
| BackColor | 16777215 | had |  |
| BackThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderStyle | 1 | had |  |
| OldBorderStyle | 1 | as BorderStyle |  |
| BorderLineStyle | 0 | as BorderStyle |  |
| BorderWidth | 0 | had |  |
| BorderColor | 10921638 | had |  |
| BorderThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| SpecialEffect | 0 | had |  |
| ScrollBars | 0 | left out | not carried yet (no equivalent behaviour here) |
| TextFontCharSet | 0 | left out | right-to-left and Asian text-input settings: not supported |
| FontName | Aptos | had |  |
| FontSize | 11 | had |  |
| TextAlign | 0 | had |  |
| ThemeFontIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| FontWeight | 400 | had |  |
| FontUnderline | False | had |  |
| FontItalic | False | had |  |
| FontBold | 0 | as FontWeight |  |
| ForeColor | 4210752 | had |  |
| ForeThemeColorIndex | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| ForeTint | 75 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| ForeShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| LineSpacing | 0 | left out | right-to-left and Asian text-input settings: not supported |
| IsHyperlink | False | left out | not carried yet (no equivalent behaviour here) |
| DisplayAsHyperlink | 0 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| HyperlinkTarget |  | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| GridlineStyleTop | 0 | had |  |
| GridlineStyleBottom | 0 | had |  |
| GridlineStyleLeft | 0 | had |  |
| GridlineStyleRight | 0 | had |  |
| GridlineColor | 10921638 | had |  |
| GridlineWidthTop | 1 | had |  |
| GridlineWidthBottom | 1 | had |  |
| GridlineWidthLeft | 1 | had |  |
| GridlineWidthRight | 1 | had |  |
| TopMargin | 0 | had |  |
| BottomMargin | 0 | had |  |
| LeftMargin | 0 | had |  |
| RightMargin | 0 | had |  |
| TopPadding | 30 | had |  |
| BottomPadding | 30 | had |  |
| LeftPadding | 30 | had |  |
| RightPadding | 30 | had |  |
| HorizontalAnchor | 0 | had |  |
| VerticalAnchor | 0 | had |  |
| CanGrow | False | had |  |
| CanShrink | False | had |  |
| DisplayWhen | 0 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| ReadingOrder | 0 | left out | right-to-left and Asian text-input settings: not supported |
| ScrollBarAlign | 0 | left out | right-to-left and Asian text-input settings: not supported |
| NumeralShapes | 0 | left out | right-to-left and Asian text-input settings: not supported |
| KeyboardLanguage | 0 | left out | right-to-left and Asian text-input settings: not supported |
| AsianLineBreak | True | left out | right-to-left and Asian text-input settings: not supported |
| InputMask |  | had |  |
| DefaultValue |  | had |  |
| ValidationRule |  | had |  |
| ValidationText |  | had |  |
| FilterLookup | 1 | left out | removed or not used by BaseCraft (no smart tags, no AutoCorrect, the filter lists are the field’s) |
| Enabled | True | had |  |
| Locked | False | had |  |
| OnClick |  | had |  |
| BeforeUpdate |  | had |  |
| AfterUpdate |  | had |  |
| OnDirty |  | catalogue only | the control-level event is in the catalogue and carried by the import; only the form raises it |
| OnChange |  | had |  |
| OnGotFocus |  | had |  |
| OnLostFocus |  | had |  |
| OnDblClick |  | had |  |
| OnMouseDown |  | added | new in this batch |
| OnMouseUp |  | added | new in this batch |
| OnMouseMove |  | added | new in this batch |
| OnKeyDown |  | had |  |
| OnKeyUp |  | added | new in this batch |
| OnKeyPress |  | added | new in this batch |
| OnEnter |  | had |  |
| OnExit |  | had |  |
| OnUndo |  | catalogue only | the control-level event is in the catalogue and carried by the import; only the form raises it |
| EnterKeyBehavior | False | had |  |
| ControlTipText |  | had |  |
| TabIndex | 10 | had |  |
| TabStop | True | had |  |
| StatusBarText |  | had |  |
| ShortcutMenuBar |  | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| HelpContextId | 0 | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| AutoTab | False | added | new in this batch |
| Vertical | False | left out | right-to-left and Asian text-input settings: not supported |
| AllowAutoCorrect | True | left out | removed or not used by BaseCraft (no smart tags, no AutoCorrect, the filter lists are the field’s) |
| IMEHold | False | left out | right-to-left and Asian text-input settings: not supported |
| IMEMode | 0 | left out | right-to-left and Asian text-input settings: not supported |
| IMESentenceMode | 3 | left out | right-to-left and Asian text-input settings: not supported |
| SmartTags |  | left out | removed or not used by BaseCraft (no smart tags, no AutoCorrect, the filter lists are the field’s) |
| Tag |  | had |  |
| ConditionalFormat |  | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| ConditionalFormat14 |  | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| FuriganaControl |  | left out | right-to-left and Asian text-input settings: not supported |
| ColumnWidth | -1 | had |  |
| ColumnOrder | 0 | had |  |
| ColumnHidden | False | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| Section | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Text |  | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| SelText |  | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| SelStart |  | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| SelLength |  | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| InSelection | False | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| AggregateType | -1 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| Layout | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| LayoutID | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| GridlineThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |

## Combo box

| Access property | Access default | BaseCraft | Note |
|---|---|---|---|
| EventProcPrefix | Modifiable23 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Name | Modifiable23 | had |  |
| ControlType | 111 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| LabelName |  | had |  |
| ControlSource |  | had |  |
| Format |  | had |  |
| DecimalPlaces | 255 | had |  |
| Visible | True | had |  |
| DatasheetCaption |  | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| ColumnCount | 1 | had |  |
| ColumnWidths |  | had |  |
| ColumnHeads | False | had |  |
| ListRows | 16 | added | new in this batch |
| ListWidth | 0 | added | new in this batch |
| SeparatorCharacters | 0 | catalogue only | read and carried by the import; no run-time effect (multivalued text is joined with « ; ») |
| Width | 1500 | had |  |
| Height | 400 | had |  |
| Top | 100 | had |  |
| Left | 1800 | had |  |
| BackStyle | 1 | had |  |
| BackColor | 16777215 | had |  |
| BackThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderStyle | 1 | had |  |
| OldBorderStyle | 1 | as BorderStyle |  |
| BorderLineStyle | 0 | as BorderStyle |  |
| BorderWidth | 0 | had |  |
| BorderColor | 10921638 | had |  |
| BorderThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| SpecialEffect | 0 | had |  |
| FontName | Aptos | had |  |
| FontSize | 11 | had |  |
| TextAlign | 0 | had |  |
| ThemeFontIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| FontWeight | 400 | had |  |
| FontUnderline | False | had |  |
| FontItalic | False | had |  |
| FontBold | 0 | as FontWeight |  |
| ForeColor | 2102279 | had |  |
| ForeThemeColorIndex | 2 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| ForeTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| ForeShade | 50 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| IsHyperlink | False | left out | not carried yet (no equivalent behaviour here) |
| DisplayAsHyperlink | 0 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| GridlineStyleTop | 0 | had |  |
| GridlineStyleBottom | 0 | had |  |
| GridlineStyleLeft | 0 | had |  |
| GridlineStyleRight | 0 | had |  |
| GridlineColor | 10921638 | had |  |
| GridlineWidthTop | 1 | had |  |
| GridlineWidthBottom | 1 | had |  |
| GridlineWidthLeft | 1 | had |  |
| GridlineWidthRight | 1 | had |  |
| TopMargin | 0 | had |  |
| BottomMargin | 0 | had |  |
| LeftMargin | 0 | had |  |
| RightMargin | 0 | had |  |
| TopPadding | 30 | had |  |
| BottomPadding | 30 | had |  |
| LeftPadding | 30 | had |  |
| RightPadding | 30 | had |  |
| HorizontalAnchor | 0 | had |  |
| VerticalAnchor | 0 | had |  |
| CanGrow | False | left out | does not apply to this kind of control here (reports print grow and shrink on text boxes, a link belongs to the subform) |
| CanShrink | False | left out | does not apply to this kind of control here (reports print grow and shrink on text boxes, a link belongs to the subform) |
| DisplayWhen | 0 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| ReadingOrder | 0 | left out | right-to-left and Asian text-input settings: not supported |
| ScrollBarAlign | 0 | left out | right-to-left and Asian text-input settings: not supported |
| NumeralShapes | 0 | left out | right-to-left and Asian text-input settings: not supported |
| KeyboardLanguage | 0 | left out | right-to-left and Asian text-input settings: not supported |
| RowSource |  | had |  |
| RowSourceType | Table/Query | had |  |
| LinkChildFields |  | left out | does not apply to this kind of control here (reports print grow and shrink on text boxes, a link belongs to the subform) |
| LinkMasterFields |  | left out | does not apply to this kind of control here (reports print grow and shrink on text boxes, a link belongs to the subform) |
| BoundColumn | 1 | had |  |
| LimitToList | False | had |  |
| AllowValueListEdits | True | left out | not carried yet: no run-time behaviour for it here (see the batch report) |
| ListItemsEditForm |  | left out | not carried yet: no run-time behaviour for it here (see the batch report) |
| InheritValueList | True | had |  |
| ShowOnlyRowSourceValues | False | left out | not carried yet: no run-time behaviour for it here (see the batch report) |
| InputMask |  | left out | does not apply to this kind of control here (reports print grow and shrink on text boxes, a link belongs to the subform) |
| DefaultValue |  | had |  |
| ValidationRule |  | had |  |
| ValidationText |  | had |  |
| Enabled | True | had |  |
| Locked | False | had |  |
| AutoExpand | True | added | new in this batch |
| OnClick |  | had |  |
| BeforeUpdate |  | had |  |
| AfterUpdate |  | had |  |
| OnDirty |  | catalogue only | the control-level event is in the catalogue and carried by the import; only the form raises it |
| OnChange |  | had |  |
| OnNotInList |  | had |  |
| OnGotFocus |  | had |  |
| OnLostFocus |  | had |  |
| OnDblClick |  | had |  |
| OnMouseDown |  | added | new in this batch |
| OnMouseUp |  | added | new in this batch |
| OnMouseMove |  | added | new in this batch |
| OnKeyDown |  | had |  |
| OnKeyUp |  | added | new in this batch |
| OnKeyPress |  | added | new in this batch |
| OnEnter |  | had |  |
| OnExit |  | had |  |
| OnUndo |  | catalogue only | the control-level event is in the catalogue and carried by the import; only the form raises it |
| ControlTipText |  | had |  |
| TabIndex | 14 | had |  |
| TabStop | True | had |  |
| StatusBarText |  | had |  |
| ShortcutMenuBar |  | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| HelpContextId | 0 | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| AllowAutoCorrect | True | left out | removed or not used by BaseCraft (no smart tags, no AutoCorrect, the filter lists are the field’s) |
| IMEHold | False | left out | right-to-left and Asian text-input settings: not supported |
| IMEMode | 0 | left out | right-to-left and Asian text-input settings: not supported |
| IMESentenceMode | 3 | left out | right-to-left and Asian text-input settings: not supported |
| SmartTags |  | left out | removed or not used by BaseCraft (no smart tags, no AutoCorrect, the filter lists are the field’s) |
| Tag |  | had |  |
| TextFontCharSet | 0 | left out | right-to-left and Asian text-input settings: not supported |
| ConditionalFormat |  | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| ConditionalFormat14 |  | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| ColumnWidth | -1 | had |  |
| ColumnOrder | 0 | had |  |
| ColumnHidden | False | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| Section | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Text |  | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| SelText |  | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| SelStart |  | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| SelLength |  | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ListCount |  | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ListIndex |  | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| InSelection | False | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| AggregateType | -1 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| Layout | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| LayoutID | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| GridlineThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |

## List box

| Access property | Access default | BaseCraft | Note |
|---|---|---|---|
| EventProcPrefix | Liste18 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Name | Liste18 | had |  |
| ControlType | 110 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| LabelName |  | had |  |
| ControlSource |  | had |  |
| Visible | True | had |  |
| DatasheetCaption |  | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| ColumnCount | 1 | had |  |
| ColumnWidths |  | had |  |
| ColumnHeads | False | had |  |
| Width | 1500 | had |  |
| Height | 400 | had |  |
| Top | 100 | had |  |
| Left | 1300 | had |  |
| BackColor | 16777215 | had |  |
| BackThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderStyle | 1 | had |  |
| OldBorderStyle | 1 | as BorderStyle |  |
| BorderLineStyle | 0 | as BorderStyle |  |
| BorderWidth | 0 | had |  |
| BorderColor | 10921638 | had |  |
| BorderThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| SpecialEffect | 0 | had |  |
| TextFontCharSet | 0 | left out | right-to-left and Asian text-input settings: not supported |
| FontName | Aptos | had |  |
| FontSize | 11 | had |  |
| FontWeight | 400 | had |  |
| FontUnderline | False | had |  |
| FontItalic | False | had |  |
| FontBold | 0 | as FontWeight |  |
| ThemeFontIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| ForeColor | 4210752 | had |  |
| ForeThemeColorIndex | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| ForeTint | 75 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| ForeShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineStyleTop | 0 | had |  |
| GridlineStyleBottom | 0 | had |  |
| GridlineStyleLeft | 0 | had |  |
| GridlineStyleRight | 0 | had |  |
| GridlineColor | 10921638 | had |  |
| GridlineWidthTop | 1 | had |  |
| GridlineWidthBottom | 1 | had |  |
| GridlineWidthLeft | 1 | had |  |
| GridlineWidthRight | 1 | had |  |
| TopPadding | 30 | had |  |
| BottomPadding | 30 | had |  |
| LeftPadding | 30 | had |  |
| RightPadding | 30 | had |  |
| HorizontalAnchor | 0 | had |  |
| VerticalAnchor | 0 | had |  |
| DisplayWhen | 0 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| ReadingOrder | 0 | left out | right-to-left and Asian text-input settings: not supported |
| ScrollBarAlign | 0 | left out | right-to-left and Asian text-input settings: not supported |
| NumeralShapes | 0 | left out | right-to-left and Asian text-input settings: not supported |
| RowSource |  | had |  |
| RowSourceType | Table/Query | had |  |
| LinkChildFields |  | left out | does not apply to this kind of control here (reports print grow and shrink on text boxes, a link belongs to the subform) |
| LinkMasterFields |  | left out | does not apply to this kind of control here (reports print grow and shrink on text boxes, a link belongs to the subform) |
| BoundColumn | 1 | had |  |
| AllowValueListEdits | True | left out | not carried yet: no run-time behaviour for it here (see the batch report) |
| ListItemsEditForm |  | left out | not carried yet: no run-time behaviour for it here (see the batch report) |
| InheritValueList | True | had |  |
| ShowOnlyRowSourceValues | False | left out | not carried yet: no run-time behaviour for it here (see the batch report) |
| DefaultValue |  | had |  |
| ValidationRule |  | had |  |
| ValidationText |  | had |  |
| Enabled | True | had |  |
| Locked | False | had |  |
| OnClick |  | had |  |
| BeforeUpdate |  | had |  |
| AfterUpdate |  | had |  |
| OnGotFocus |  | had |  |
| OnLostFocus |  | had |  |
| OnDblClick |  | had |  |
| OnMouseDown |  | added | new in this batch |
| OnMouseUp |  | added | new in this batch |
| OnMouseMove |  | added | new in this batch |
| OnKeyDown |  | had |  |
| OnKeyUp |  | added | new in this batch |
| OnKeyPress |  | added | new in this batch |
| OnEnter |  | had |  |
| OnExit |  | had |  |
| ControlTipText |  | had |  |
| TabIndex | 11 | had |  |
| TabStop | True | had |  |
| MultiSelect | 0 | carried | None, Simple, Extended; Value is Null when several rows are picked, picked rows read from Python (items_selected, selected), never saved to the field |
| StatusBarText |  | had |  |
| ShortcutMenuBar |  | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| HelpContextId | 0 | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| IMEHold | False | left out | right-to-left and Asian text-input settings: not supported |
| IMEMode | 0 | left out | right-to-left and Asian text-input settings: not supported |
| IMESentenceMode | 3 | left out | right-to-left and Asian text-input settings: not supported |
| SmartTags |  | left out | removed or not used by BaseCraft (no smart tags, no AutoCorrect, the filter lists are the field’s) |
| Tag |  | had |  |
| ColumnWidth | -1 | had |  |
| ColumnOrder | 0 | had |  |
| ColumnHidden | False | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| Section | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ListCount |  | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ListIndex |  | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| InSelection | False | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| AggregateType | -1 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| Layout | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| LayoutID | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| GridlineThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |

## Check box

| Access property | Access default | BaseCraft | Note |
|---|---|---|---|
| EventProcPrefix | Cocher21 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Name | Cocher21 | had |  |
| ControlType | 106 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| LabelName |  | had |  |
| ControlSource |  | had |  |
| Visible | True | had |  |
| TripleState | False | catalogue only | read and carried by the import; no run-time effect yet |
| DatasheetCaption |  | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| Width | 1500 | had |  |
| Height | 400 | had |  |
| Top | 100 | had |  |
| Left | 1600 | had |  |
| BorderStyle | 1 | had |  |
| OldBorderStyle | 1 | as BorderStyle |  |
| BorderLineStyle | 0 | as BorderStyle |  |
| BorderWidth | 0 | had |  |
| BorderColor | 10921638 | had |  |
| BorderThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| SpecialEffect | 0 | left out | does not apply to this kind of control here (reports print grow and shrink on text boxes, a link belongs to the subform) |
| GridlineStyleTop | 0 | had |  |
| GridlineStyleBottom | 0 | had |  |
| GridlineStyleLeft | 0 | had |  |
| GridlineStyleRight | 0 | had |  |
| GridlineColor | 10921638 | had |  |
| GridlineWidthTop | 1 | had |  |
| GridlineWidthBottom | 1 | had |  |
| GridlineWidthLeft | 1 | had |  |
| GridlineWidthRight | 1 | had |  |
| TopPadding | 30 | had |  |
| BottomPadding | 30 | had |  |
| LeftPadding | 30 | had |  |
| RightPadding | 30 | had |  |
| HorizontalAnchor | 0 | had |  |
| VerticalAnchor | 0 | had |  |
| DisplayWhen | 0 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| ReadingOrder | 0 | left out | right-to-left and Asian text-input settings: not supported |
| DefaultValue |  | had |  |
| ValidationRule |  | had |  |
| ValidationText |  | had |  |
| Enabled | True | had |  |
| Locked | False | had |  |
| OnClick |  | had |  |
| BeforeUpdate |  | had |  |
| AfterUpdate |  | had |  |
| OnGotFocus |  | had |  |
| OnLostFocus |  | had |  |
| OnDblClick |  | had |  |
| OnMouseDown |  | added | new in this batch |
| OnMouseUp |  | added | new in this batch |
| OnMouseMove |  | added | new in this batch |
| OnKeyDown |  | had |  |
| OnKeyUp |  | added | new in this batch |
| OnKeyPress |  | added | new in this batch |
| OnEnter |  | had |  |
| OnExit |  | had |  |
| ControlTipText |  | had |  |
| TabIndex | 13 | had |  |
| TabStop | True | had |  |
| StatusBarText |  | had |  |
| ShortcutMenuBar |  | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| HelpContextId | 0 | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| Tag |  | had |  |
| ColumnWidth | -1 | had |  |
| ColumnOrder | 0 | had |  |
| ColumnHidden | False | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| Section | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| InSelection | False | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| AggregateType | -1 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| Layout | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| LayoutID | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| GridlineThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |

## Option group

| Access property | Access default | BaseCraft | Note |
|---|---|---|---|
| EventProcPrefix | Cadre20 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Name | Cadre20 | had |  |
| ControlType | 107 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| LabelName |  | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| ControlSource |  | had |  |
| Visible | True | had |  |
| DatasheetCaption |  | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| Width | 1500 | had |  |
| Height | 400 | had |  |
| Top | 100 | had |  |
| Left | 1500 | had |  |
| BackStyle | 0 | had |  |
| BackColor | 16777215 | had |  |
| BackThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderStyle | 1 | had |  |
| OldBorderStyle | 1 | as BorderStyle |  |
| BorderLineStyle | 0 | as BorderStyle |  |
| BorderWidth | 0 | had |  |
| BorderColor | 10921638 | had |  |
| BorderThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| SpecialEffect | 3 | had |  |
| HorizontalAnchor | 0 | had |  |
| VerticalAnchor | 0 | had |  |
| DisplayWhen | 0 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| DefaultValue |  | had |  |
| ValidationRule |  | had |  |
| ValidationText |  | had |  |
| Enabled | True | had |  |
| Locked | False | had |  |
| OnClick |  | had |  |
| BeforeUpdate |  | had |  |
| AfterUpdate |  | had |  |
| OnDblClick |  | had |  |
| OnMouseDown |  | added | new in this batch |
| OnMouseUp |  | added | new in this batch |
| OnMouseMove |  | added | new in this batch |
| OnEnter |  | had |  |
| OnExit |  | had |  |
| ControlTipText |  | had |  |
| TabIndex | 12 | had |  |
| TabStop | True | had |  |
| StatusBarText |  | had |  |
| ShortcutMenuBar |  | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| HelpContextId | 0 | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| Tag |  | had |  |
| ColumnWidth | -1 | had |  |
| ColumnOrder | 0 | had |  |
| ColumnHidden | False | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| Section | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| InSelection | False | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| AggregateType | -1 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| Layout | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| LayoutID | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |

## Option button

| Access property | Access default | BaseCraft | Note |
|---|---|---|---|
| EventProcPrefix | Option7 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Name | Option7 | had |  |
| ControlType | 105 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| LabelName |  | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| ControlSource |  | left out | not carried yet (no equivalent behaviour here) |
| Visible | True | had |  |
| TripleState | False | catalogue only | read and carried by the import; no run-time effect yet |
| DatasheetCaption |  | left out | datasheet look of a form: kept per user in the datasheet options, not per form |
| Width | 1500 | had |  |
| Height | 400 | had |  |
| Top | 100 | had |  |
| Left | 600 | had |  |
| BorderStyle | 1 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| OldBorderStyle | 1 | left out | not carried yet (no equivalent behaviour here) |
| BorderLineStyle | 0 | left out | not carried yet (no equivalent behaviour here) |
| BorderWidth | 0 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| BorderColor | 10921638 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| BorderThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| SpecialEffect | 0 | left out | does not apply to this kind of control here (reports print grow and shrink on text boxes, a link belongs to the subform) |
| GridlineStyleTop | 0 | had |  |
| GridlineStyleBottom | 0 | had |  |
| GridlineStyleLeft | 0 | had |  |
| GridlineStyleRight | 0 | had |  |
| GridlineColor | 10921638 | had |  |
| GridlineWidthTop | 1 | had |  |
| GridlineWidthBottom | 1 | had |  |
| GridlineWidthLeft | 1 | had |  |
| GridlineWidthRight | 1 | had |  |
| TopPadding | 30 | had |  |
| BottomPadding | 30 | had |  |
| LeftPadding | 30 | had |  |
| RightPadding | 30 | had |  |
| HorizontalAnchor | 0 | had |  |
| VerticalAnchor | 0 | had |  |
| DisplayWhen | 0 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| ReadingOrder | 0 | left out | right-to-left and Asian text-input settings: not supported |
| DefaultValue |  | left out | not carried yet (no equivalent behaviour here) |
| ValidationRule |  | left out | not carried yet (no equivalent behaviour here) |
| ValidationText |  | left out | not carried yet (no equivalent behaviour here) |
| Enabled | True | had |  |
| Locked | False | left out | not carried yet (no equivalent behaviour here) |
| OnClick |  | had |  |
| BeforeUpdate |  | had |  |
| AfterUpdate |  | had |  |
| OnGotFocus |  | had |  |
| OnLostFocus |  | had |  |
| OnDblClick |  | had |  |
| OnMouseDown |  | added | new in this batch |
| OnMouseUp |  | added | new in this batch |
| OnMouseMove |  | added | new in this batch |
| OnKeyDown |  | had |  |
| OnKeyUp |  | added | new in this batch |
| OnKeyPress |  | added | new in this batch |
| OnEnter |  | had |  |
| OnExit |  | had |  |
| ControlTipText |  | had |  |
| TabIndex | 5 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| TabStop | True | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| StatusBarText |  | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| ShortcutMenuBar |  | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| HelpContextId | 0 | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| Tag |  | had |  |
| ColumnWidth | -1 | left out | not carried yet (no equivalent behaviour here) |
| ColumnOrder | 0 | left out | not carried yet (no equivalent behaviour here) |
| ColumnHidden | False | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| Section | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| InSelection | False | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| AggregateType | -1 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| Layout | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| LayoutID | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| GridlineThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |

## Toggle button

| Access property | Access default | BaseCraft | Note |
|---|---|---|---|
| EventProcPrefix | Bascule4 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Name | Bascule4 | had |  |
| ControlType | 122 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Caption |  | had |  |
| ControlSource |  | had |  |
| PictureType | 0 | left out | not carried yet (no equivalent behaviour here) |
| Visible | True | had |  |
| TripleState | False | catalogue only | read and carried by the import; no run-time effect yet |
| Picture | (aucun) | left out | not carried yet (no equivalent behaviour here) |
| PictureData |  | left out | PivotTable and PivotChart views were dropped; picture palettes are not used |
| Width | 1500 | had |  |
| Height | 400 | had |  |
| Top | 100 | had |  |
| Left | 300 | had |  |
| UseTheme | True | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| Shape | 2 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| Bevel | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| Glow | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| Shadow | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| SoftEdges | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| Gradient | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| QuickStyle | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| QuickStyleMask | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackColor | 14790982 | had |  |
| BackThemeColorIndex | 4 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackTint | 60 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderStyle | 0 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| OldBorderStyle | 0 | left out | not carried yet (no equivalent behaviour here) |
| BorderLineStyle | 0 | left out | not carried yet (no equivalent behaviour here) |
| BorderWidth | 0 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| BorderColor | 14790982 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| BorderThemeColorIndex | 4 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderTint | 60 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| HoverColor | 15453059 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| HoverThemeColorIndex | 4 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| HoverTint | 40 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| HoverShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| PressedColor | 6440976 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| PressedThemeColorIndex | 4 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| PressedTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| PressedShade | 75 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| HoverForeColor | 4210752 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| HoverForeThemeColorIndex | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| HoverForeTint | 75 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| HoverForeShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| PressedForeColor | 16777215 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| PressedForeThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| PressedForeTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| PressedForeShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| TextFontCharSet | 0 | left out | right-to-left and Asian text-input settings: not supported |
| FontName | Aptos | had |  |
| FontSize | 10 | had |  |
| FontWeight | 700 | had |  |
| FontUnderline | False | had |  |
| FontItalic | False | had |  |
| FontBold | 1 | as FontWeight |  |
| ForeColor | 4210752 | had |  |
| ThemeFontIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| ForeThemeColorIndex | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| ForeTint | 75 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| ForeShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineStyleTop | 0 | had |  |
| GridlineStyleBottom | 0 | had |  |
| GridlineStyleLeft | 0 | had |  |
| GridlineStyleRight | 0 | had |  |
| GridlineColor | 10921638 | had |  |
| GridlineWidthTop | 1 | had |  |
| GridlineWidthBottom | 1 | had |  |
| GridlineWidthLeft | 1 | had |  |
| GridlineWidthRight | 1 | had |  |
| TopPadding | 30 | had |  |
| BottomPadding | 30 | had |  |
| LeftPadding | 30 | had |  |
| RightPadding | 30 | had |  |
| HorizontalAnchor | 0 | had |  |
| VerticalAnchor | 0 | had |  |
| DisplayWhen | 0 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| ReadingOrder | 0 | left out | right-to-left and Asian text-input settings: not supported |
| DefaultValue |  | had |  |
| ValidationRule |  | had |  |
| ValidationText |  | had |  |
| Enabled | True | had |  |
| Locked | False | had |  |
| OnClick |  | had |  |
| BeforeUpdate |  | had |  |
| AfterUpdate |  | had |  |
| OnGotFocus |  | had |  |
| OnLostFocus |  | had |  |
| OnDblClick |  | had |  |
| OnMouseDown |  | added | new in this batch |
| OnMouseUp |  | added | new in this batch |
| OnMouseMove |  | added | new in this batch |
| OnKeyDown |  | had |  |
| OnKeyUp |  | added | new in this batch |
| OnKeyPress |  | added | new in this batch |
| OnEnter |  | had |  |
| OnExit |  | had |  |
| ControlTipText |  | had |  |
| TabIndex | 2 | had |  |
| TabStop | True | had |  |
| StatusBarText |  | had |  |
| ShortcutMenuBar |  | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| HelpContextId | 0 | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| Tag |  | had |  |
| ColumnWidth | -1 | left out | not carried yet (no equivalent behaviour here) |
| ColumnOrder | 0 | left out | not carried yet (no equivalent behaviour here) |
| ColumnHidden | False | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| Section | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ObjectPalette |  | left out | cache or identifier that Access writes itself |
| InSelection | False | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| AggregateType | -1 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| ImageData |  | left out | PivotTable and PivotChart views were dropped; picture palettes are not used |
| Layout | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| LayoutID | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| GridlineThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |

## Command button

| Access property | Access default | BaseCraft | Note |
|---|---|---|---|
| EventProcPrefix | Commande9 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Name | Commande9 | had |  |
| ControlType | 104 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Caption |  | had |  |
| PictureCaptionArrangement | 0 | left out | not carried yet: no run-time behaviour for it here (see the batch report) |
| Visible | True | had |  |
| CursorOnHover | 0 | left out | not carried yet: no run-time behaviour for it here (see the batch report) |
| PictureType | 0 | had |  |
| PictureData |  | left out | PivotTable and PivotChart views were dropped; picture palettes are not used |
| Picture | (aucun) | had |  |
| Width | 1500 | had |  |
| Height | 400 | had |  |
| Top | 100 | had |  |
| Left | 800 | had |  |
| BackStyle | 1 | had |  |
| Transparent | False | left out | not carried yet: no run-time behaviour for it here (see the batch report) |
| UseTheme | True | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| Shape | 1 | had |  |
| Bevel | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| Glow | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| Shadow | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| SoftEdges | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| Gradient | 12 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| QuickStyle | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| QuickStyleMask | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackColor | 14790982 | had |  |
| BackThemeColorIndex | 4 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackTint | 60 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderStyle | 1 | had |  |
| OldBorderStyle | 1 | as BorderStyle |  |
| BorderLineStyle | 0 | as BorderStyle |  |
| BorderWidth | 0 | had |  |
| BorderColor | 14790982 | had |  |
| BorderThemeColorIndex | 4 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderTint | 60 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| HoverColor | 15453059 | had |  |
| HoverThemeColorIndex | 4 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| HoverTint | 40 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| HoverShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| PressedColor | 6440976 | had |  |
| PressedThemeColorIndex | 4 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| PressedTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| PressedShade | 75 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| HoverForeColor | 4210752 | had |  |
| HoverForeThemeColorIndex | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| HoverForeTint | 75 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| HoverForeShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| PressedForeColor | 4210752 | had |  |
| PressedForeThemeColorIndex | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| PressedForeTint | 75 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| PressedForeShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| FontName | Aptos | had |  |
| FontSize | 11 | had |  |
| Alignment | 2 | left out | not carried yet: no run-time behaviour for it here (see the batch report) |
| FontWeight | 400 | had |  |
| FontUnderline | False | had |  |
| FontItalic | False | had |  |
| FontBold | 0 | as FontWeight |  |
| ForeColor | 4210752 | had |  |
| ThemeFontIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| ForeThemeColorIndex | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| ForeTint | 75 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| ForeShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| HyperlinkAddress |  | carried | command button, label and image; web, mail and objects of the base (Sub Address); only while content is enabled; a file address is never opened |
| HyperlinkSubAddress |  | carried | « Form X », « Report X », « Table X », « Query X » with an empty Address opens that object; else the anchor of the address |
| HyperlinkTarget |  | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| HyperlinkBinderDescription |  | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| GridlineStyleTop | 0 | had |  |
| GridlineStyleBottom | 0 | had |  |
| GridlineStyleLeft | 0 | had |  |
| GridlineStyleRight | 0 | had |  |
| GridlineColor | 10921638 | had |  |
| GridlineWidthTop | 1 | had |  |
| GridlineWidthBottom | 1 | had |  |
| GridlineWidthLeft | 1 | had |  |
| GridlineWidthRight | 1 | had |  |
| TopPadding | 30 | had |  |
| BottomPadding | 30 | had |  |
| LeftPadding | 30 | had |  |
| RightPadding | 30 | had |  |
| HorizontalAnchor | 0 | had |  |
| VerticalAnchor | 0 | had |  |
| DisplayWhen | 0 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| ReadingOrder | 0 | left out | right-to-left and Asian text-input settings: not supported |
| Enabled | True | had |  |
| OnClick |  | had |  |
| OnGotFocus |  | had |  |
| OnLostFocus |  | had |  |
| OnDblClick |  | had |  |
| OnMouseDown |  | added | new in this batch |
| OnMouseUp |  | added | new in this batch |
| OnMouseMove |  | added | new in this batch |
| OnKeyDown |  | had |  |
| OnKeyUp |  | added | new in this batch |
| OnKeyPress |  | added | new in this batch |
| OnEnter |  | had |  |
| OnExit |  | had |  |
| Default | False | had |  |
| Cancel | False | had |  |
| ControlTipText |  | had |  |
| TabIndex | 6 | had |  |
| TabStop | True | had |  |
| StatusBarText |  | had |  |
| ShortcutMenuBar |  | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| AutoRepeat | False | left out | not carried yet: no run-time behaviour for it here (see the batch report) |
| HelpContextId | 0 | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| Tag |  | had |  |
| Section | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ObjectPalette |  | left out | cache or identifier that Access writes itself |
| InSelection | False | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| TextFontCharSet | 0 | left out | right-to-left and Asian text-input settings: not supported |
| ImageData |  | left out | PivotTable and PivotChart views were dropped; picture palettes are not used |
| Layout | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| LayoutID | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| GridlineThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |

## Label

| Access property | Access default | BaseCraft | Note |
|---|---|---|---|
| EventProcPrefix | Étiquette8 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Name | Étiquette8 | had |  |
| ControlType | 100 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Caption |  | had |  |
| Visible | True | had |  |
| Width | 1500 | had |  |
| Height | 400 | had |  |
| Top | 100 | had |  |
| Left | 700 | had |  |
| BackStyle | 0 | had |  |
| BackColor | 16777215 | had |  |
| BackThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderStyle | 0 | had |  |
| OldBorderStyle | 0 | as BorderStyle |  |
| BorderLineStyle | 0 | as BorderStyle |  |
| BorderWidth | 0 | had |  |
| BorderColor | 8355711 | had |  |
| BorderThemeColorIndex | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderTint | 50 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| SpecialEffect | 0 | had |  |
| TextFontCharSet | 0 | left out | right-to-left and Asian text-input settings: not supported |
| FontName | Aptos | had |  |
| FontSize | 11 | had |  |
| TextAlign | 0 | had |  |
| ThemeFontIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| FontWeight | 400 | had |  |
| FontUnderline | False | had |  |
| FontItalic | False | had |  |
| FontBold | 0 | as FontWeight |  |
| ForeColor | 6710886 | had |  |
| ForeThemeColorIndex | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| ForeTint | 60 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| ForeShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| LineSpacing | 0 | left out | right-to-left and Asian text-input settings: not supported |
| HyperlinkAddress |  | had |  |
| HyperlinkSubAddress |  | carried | « Form X », « Report X », « Table X », « Query X » with an empty Address opens that object; else the anchor of the address |
| HyperlinkTarget |  | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| HyperlinkBinderDescription |  | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| GridlineStyleTop | 0 | had |  |
| GridlineStyleBottom | 0 | had |  |
| GridlineStyleLeft | 0 | had |  |
| GridlineStyleRight | 0 | had |  |
| GridlineColor | 10921638 | had |  |
| GridlineWidthTop | 1 | had |  |
| GridlineWidthBottom | 1 | had |  |
| GridlineWidthLeft | 1 | had |  |
| GridlineWidthRight | 1 | had |  |
| TopMargin | 0 | had |  |
| BottomMargin | 0 | had |  |
| LeftMargin | 0 | had |  |
| RightMargin | 0 | had |  |
| TopPadding | 30 | had |  |
| BottomPadding | 30 | had |  |
| LeftPadding | 30 | had |  |
| RightPadding | 30 | had |  |
| HorizontalAnchor | 0 | had |  |
| VerticalAnchor | 0 | had |  |
| DisplayWhen | 0 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| ReadingOrder | 0 | left out | right-to-left and Asian text-input settings: not supported |
| NumeralShapes | 0 | left out | right-to-left and Asian text-input settings: not supported |
| OnClick |  | had |  |
| OnDblClick |  | had |  |
| OnMouseDown |  | added | new in this batch |
| OnMouseUp |  | added | new in this batch |
| OnMouseMove |  | added | new in this batch |
| ControlTipText |  | had |  |
| ShortcutMenuBar |  | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| HelpContextId | 0 | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| Vertical | False | left out | right-to-left and Asian text-input settings: not supported |
| SmartTags |  | left out | removed or not used by BaseCraft (no smart tags, no AutoCorrect, the filter lists are the field’s) |
| Tag |  | had |  |
| Section | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| InSelection | False | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Layout | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| LayoutID | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| GridlineThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |

## Image

| Access property | Access default | BaseCraft | Note |
|---|---|---|---|
| EventProcPrefix | Image24 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Name | Image24 | had |  |
| ControlType | 103 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ControlSource |  | left out | not carried yet (no equivalent behaviour here) |
| Visible | True | had |  |
| PictureType | 0 | had |  |
| Picture | (aucun) | had |  |
| PictureData |  | left out | PivotTable and PivotChart views were dropped; picture palettes are not used |
| PictureTiling | False | had |  |
| SizeMode | 3 | had |  |
| PictureAlignment | 2 | had |  |
| Width | 1500 | had |  |
| Height | 400 | had |  |
| Top | 100 | had |  |
| Left | 1900 | had |  |
| BackStyle | 0 | had |  |
| BackColor | 16777215 | had |  |
| BackThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderStyle | 0 | had |  |
| OldBorderStyle | 0 | as BorderStyle |  |
| BorderLineStyle | 0 | as BorderStyle |  |
| BorderWidth | 0 | had |  |
| BorderColor | 10921638 | had |  |
| BorderThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| SpecialEffect | 0 | had |  |
| HyperlinkAddress |  | carried | command button, label and image; web, mail and objects of the base (Sub Address); only while content is enabled; a file address is never opened |
| HyperlinkSubAddress |  | carried | « Form X », « Report X », « Table X », « Query X » with an empty Address opens that object; else the anchor of the address |
| HyperlinkTarget |  | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| HyperlinkBinderDescription |  | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| GridlineStyleTop | 0 | had |  |
| GridlineStyleBottom | 0 | had |  |
| GridlineStyleLeft | 0 | had |  |
| GridlineStyleRight | 0 | had |  |
| GridlineColor | 10921638 | had |  |
| GridlineWidthTop | 1 | had |  |
| GridlineWidthBottom | 1 | had |  |
| GridlineWidthLeft | 1 | had |  |
| GridlineWidthRight | 1 | had |  |
| TopPadding | 30 | had |  |
| BottomPadding | 30 | had |  |
| LeftPadding | 30 | had |  |
| RightPadding | 30 | had |  |
| HorizontalAnchor | 0 | had |  |
| VerticalAnchor | 0 | had |  |
| DisplayWhen | 0 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| OnClick |  | had |  |
| OnDblClick |  | had |  |
| OnMouseDown |  | added | new in this batch |
| OnMouseUp |  | added | new in this batch |
| OnMouseMove |  | added | new in this batch |
| ControlTipText |  | had |  |
| ShortcutMenuBar |  | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| HelpContextId | 0 | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| Tag |  | had |  |
| Section | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ObjectPalette |  | left out | cache or identifier that Access writes itself |
| ImageHeight | 0 | left out | not carried yet: no run-time behaviour for it here (see the batch report) |
| ImageWidth | 0 | left out | not carried yet: no run-time behaviour for it here (see the batch report) |
| InSelection | False | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ImageData |  | left out | PivotTable and PivotChart views were dropped; picture palettes are not used |
| Layout | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| LayoutID | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| GridlineThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |

## Line

| Access property | Access default | BaseCraft | Note |
|---|---|---|---|
| EventProcPrefix | Trait10 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Name | Trait10 | had |  |
| ControlType | 102 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Visible | True | had |  |
| LineSlant | False | had |  |
| Width | 1500 | had |  |
| Height | 400 | had |  |
| Top | 100 | had |  |
| Left | 900 | had |  |
| BorderStyle | 1 | had |  |
| OldBorderStyle | 1 | as BorderStyle |  |
| BorderLineStyle | 0 | as BorderStyle |  |
| BorderWidth | 0 | had |  |
| BorderColor | 0 | had |  |
| BorderThemeColorIndex | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| SpecialEffect | 0 | left out | does not apply to this kind of control here (reports print grow and shrink on text boxes, a link belongs to the subform) |
| GridlineStyleTop | 0 | left out | not carried yet (no equivalent behaviour here) |
| GridlineStyleBottom | 0 | left out | not carried yet (no equivalent behaviour here) |
| GridlineStyleLeft | 0 | left out | not carried yet (no equivalent behaviour here) |
| GridlineStyleRight | 0 | left out | not carried yet (no equivalent behaviour here) |
| GridlineColor | 10921638 | left out | not carried yet (no equivalent behaviour here) |
| GridlineWidthTop | 1 | left out | not carried yet (no equivalent behaviour here) |
| GridlineWidthBottom | 1 | left out | not carried yet (no equivalent behaviour here) |
| GridlineWidthLeft | 1 | left out | not carried yet (no equivalent behaviour here) |
| GridlineWidthRight | 1 | left out | not carried yet (no equivalent behaviour here) |
| TopPadding | 30 | had |  |
| BottomPadding | 30 | had |  |
| LeftPadding | 30 | had |  |
| RightPadding | 30 | had |  |
| HorizontalAnchor | 0 | had |  |
| VerticalAnchor | 0 | had |  |
| DisplayWhen | 0 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| Tag |  | had |  |
| Section | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| InSelection | False | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Layout | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| LayoutID | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| GridlineThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |

## Rectangle

| Access property | Access default | BaseCraft | Note |
|---|---|---|---|
| EventProcPrefix | Boîte19 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Name | Boîte19 | had |  |
| ControlType | 101 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Visible | True | had |  |
| Width | 1500 | had |  |
| Height | 400 | had |  |
| Top | 100 | had |  |
| Left | 1400 | had |  |
| BackStyle | 0 | had |  |
| BackColor | 16777215 | had |  |
| BackThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderStyle | 1 | had |  |
| OldBorderStyle | 1 | as BorderStyle |  |
| BorderLineStyle | 0 | as BorderStyle |  |
| BorderWidth | 0 | had |  |
| BorderColor | 10921638 | had |  |
| BorderThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| SpecialEffect | 3 | had |  |
| GridlineStyleTop | 0 | had |  |
| GridlineStyleBottom | 0 | had |  |
| GridlineStyleLeft | 0 | had |  |
| GridlineStyleRight | 0 | had |  |
| GridlineColor | 10921638 | had |  |
| GridlineWidthTop | 1 | had |  |
| GridlineWidthBottom | 1 | had |  |
| GridlineWidthLeft | 1 | had |  |
| GridlineWidthRight | 1 | had |  |
| TopPadding | 30 | had |  |
| BottomPadding | 30 | had |  |
| LeftPadding | 30 | had |  |
| RightPadding | 30 | had |  |
| HorizontalAnchor | 0 | had |  |
| VerticalAnchor | 0 | had |  |
| DisplayWhen | 0 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| OnClick |  | left out | only the controls that take a click have these events here (a section, a line or a bare rectangle has none) |
| OnDblClick |  | left out | only the controls that take a click have these events here (a section, a line or a bare rectangle has none) |
| OnMouseDown |  | added | new in this batch |
| OnMouseUp |  | added | new in this batch |
| OnMouseMove |  | added | new in this batch |
| Tag |  | had |  |
| Section | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| InSelection | False | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Layout | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| LayoutID | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| GridlineThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |

## Subform / subreport

| Access property | Access default | BaseCraft | Note |
|---|---|---|---|
| EventProcPrefix | Fille3 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Name | Fille3 | had |  |
| ControlType | 112 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Visible | True | had |  |
| SourceObject |  | had |  |
| LinkMasterFields |  | had |  |
| LinkChildFields |  | had |  |
| LabelName |  | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| Width | 1500 | had |  |
| Height | 400 | had |  |
| Top | 100 | had |  |
| Left | 200 | had |  |
| BorderStyle | 1 | had |  |
| OldBorderStyle | 1 | as BorderStyle |  |
| BorderLineStyle | 0 | as BorderStyle |  |
| BorderWidth | 0 | had |  |
| BorderColor | 10921638 | had |  |
| BorderThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| SpecialEffect | 0 | had |  |
| GridlineStyleTop | 0 | had |  |
| GridlineStyleBottom | 0 | had |  |
| GridlineStyleLeft | 0 | had |  |
| GridlineStyleRight | 0 | had |  |
| GridlineColor | 10921638 | had |  |
| GridlineWidthTop | 1 | had |  |
| GridlineWidthBottom | 1 | had |  |
| GridlineWidthLeft | 1 | had |  |
| GridlineWidthRight | 1 | had |  |
| TopPadding | 30 | had |  |
| BottomPadding | 30 | had |  |
| LeftPadding | 30 | had |  |
| RightPadding | 30 | had |  |
| HorizontalAnchor | 0 | had |  |
| VerticalAnchor | 0 | had |  |
| CanGrow | True | had |  |
| CanShrink | False | had |  |
| DisplayWhen | 0 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| FilterOnEmptyMaster | True | left out | not carried yet: no run-time behaviour for it here (see the batch report) |
| Enabled | True | had |  |
| Locked | False | had |  |
| ShowPageHeaderAndPageFooter | True | left out | not carried yet: no run-time behaviour for it here (see the batch report) |
| OnEnter |  | had |  |
| OnExit |  | had |  |
| TabIndex | 1 | had |  |
| TabStop | True | had |  |
| StatusBarText |  | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| Tag |  | had |  |
| Section | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| InSelection | False | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Layout | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| LayoutID | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| GridlineThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |

## Tab control

| Access property | Access default | BaseCraft | Note |
|---|---|---|---|
| EventProcPrefix | CtlTab0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Name | CtlTab0 | had |  |
| ControlType | 123 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Visible | True | had |  |
| MultiRow | False | added | new in this batch |
| TabFixedWidth | 0 | added | new in this batch |
| TabFixedHeight | 0 | added | new in this batch |
| Style | 0 | added | new in this batch |
| Width | 1502 | had |  |
| Height | 405 | had |  |
| Top | 98 | had |  |
| Left | 98 | had |  |
| BackStyle | 1 | left out | not carried yet (no equivalent behaviour here) |
| UseTheme | True | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| Shape | 3 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| Gradient | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackColor | 14277081 | added | new in this batch |
| BackThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackShade | 85 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderStyle | 1 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| OldBorderStyle | 1 | left out | not carried yet (no equivalent behaviour here) |
| BorderLineStyle | 0 | left out | not carried yet (no equivalent behaviour here) |
| BorderColor | 13598509 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| BorderThemeColorIndex | 2 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderTint | 60 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| HoverColor | 16777215 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| HoverThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| HoverTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| HoverShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| PressedColor | 16777215 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| PressedThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| PressedTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| PressedShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| HoverForeColor | 4210752 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| HoverForeThemeColorIndex | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| HoverForeTint | 75 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| HoverForeShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| PressedForeColor | 4210752 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| PressedForeThemeColorIndex | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| PressedForeTint | 75 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| PressedForeShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| ForeColor | 4210752 | added | new in this batch |
| ForeThemeColorIndex | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| ForeTint | 75 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| ForeShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| TextFontCharSet | 0 | left out | right-to-left and Asian text-input settings: not supported |
| FontName | Aptos Display | added | new in this batch |
| FontSize | 11 | added | new in this batch |
| FontWeight | 400 | added | new in this batch |
| FontUnderline | False | added | new in this batch |
| FontItalic | False | added | new in this batch |
| FontBold | 0 | as FontWeight |  |
| ThemeFontIndex | 0 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| TopPadding | 30 | had |  |
| BottomPadding | 30 | had |  |
| LeftPadding | 30 | had |  |
| RightPadding | 30 | had |  |
| GridlineStyleTop | 0 | had |  |
| GridlineStyleBottom | 0 | had |  |
| GridlineStyleLeft | 0 | had |  |
| GridlineStyleRight | 0 | had |  |
| GridlineColor | 10921638 | had |  |
| GridlineWidthTop | 1 | had |  |
| GridlineWidthBottom | 1 | had |  |
| GridlineWidthLeft | 1 | had |  |
| GridlineWidthRight | 1 | had |  |
| HorizontalAnchor | 0 | had |  |
| VerticalAnchor | 0 | had |  |
| GridlineThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| DisplayWhen | 0 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| Enabled | True | added | new in this batch |
| OnClick |  | had |  |
| OnChange |  | had |  |
| OnDblClick |  | had |  |
| OnMouseDown |  | added | new in this batch |
| OnMouseUp |  | added | new in this batch |
| OnMouseMove |  | added | new in this batch |
| OnKeyDown |  | added | new in this batch |
| OnKeyUp |  | added | new in this batch |
| OnKeyPress |  | left out | not carried yet (no equivalent behaviour here) |
| TabIndex | 0 | had |  |
| TabStop | True | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| StatusBarText |  | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| ShortcutMenuBar |  | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| HelpContextId | 0 | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| Tag |  | had |  |
| Section | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| InSelection | False | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |

## Page break

| Access property | Access default | BaseCraft | Note |
|---|---|---|---|
| EventProcPrefix | SautDePage22 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Name | SautDePage22 | had |  |
| ControlType | 118 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Top | 100 | had |  |
| Left | 0 | had |  |
| Tag |  | had |  |
| Section | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Visible | True | had |  |
| InSelection | False | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |

## Navigation control

| Access property | Access default | BaseCraft | Note |
|---|---|---|---|
| EventProcPrefix | ContrôleNavigation11 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Name | ContrôleNavigation11 | had |  |
| ControlType | 129 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| NavigationSubform | SousFormulaireNavigation | left out | not carried yet: no run-time behaviour for it here (see the batch report) |
| NavigationParent |  | left out | not carried yet: no run-time behaviour for it here (see the batch report) |
| NavigationChild |  | left out | not carried yet: no run-time behaviour for it here (see the batch report) |
| Span | 0 | left out | not carried yet: no run-time behaviour for it here (see the batch report) |
| Visible | True | had |  |
| Width | 7200 | had |  |
| Height | 402 | had |  |
| Top | 68 | had |  |
| Left | 998 | had |  |
| BackStyle | 1 | had |  |
| BackColor | 16777215 | had |  |
| BackThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BackShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderStyle | 0 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| OldBorderStyle | 0 | left out | not carried yet (no equivalent behaviour here) |
| BorderLineStyle | 0 | left out | not carried yet (no equivalent behaviour here) |
| BorderWidth | 1 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| BorderColor | 16777215 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| BorderThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| BorderShade | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| LineSpacing | 0 | left out | right-to-left and Asian text-input settings: not supported |
| GridlineStyleTop | 0 | had |  |
| GridlineStyleBottom | 0 | had |  |
| GridlineStyleLeft | 0 | had |  |
| GridlineStyleRight | 0 | had |  |
| GridlineColor | 10921638 | had |  |
| GridlineThemeColorIndex | 1 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineTint | 100 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineShade | 65 | left out | Office theme index or effect: the colour or font itself is stored, themes are BaseCraft’s own (Design > Themes) |
| GridlineWidthTop | 1 | had |  |
| GridlineWidthBottom | 1 | had |  |
| GridlineWidthLeft | 1 | had |  |
| GridlineWidthRight | 1 | had |  |
| TopPadding | 0 | had |  |
| BottomPadding | 0 | had |  |
| LeftPadding | 30 | had |  |
| RightPadding | 30 | had |  |
| HorizontalAnchor | 2 | had |  |
| VerticalAnchor | 0 | had |  |
| DisplayWhen | 0 | left out | not carried: conditional formatting has its own dialog, Display When is the screen/print split of reports, a hyperlink is the Hyperlink Address |
| ReadingOrder | 0 | left out | right-to-left and Asian text-input settings: not supported |
| NumeralShapes | 0 | left out | right-to-left and Asian text-input settings: not supported |
| KeyboardLanguage | 0 | left out | right-to-left and Asian text-input settings: not supported |
| Enabled | True | left out | not carried yet (no equivalent behaviour here) |
| OnClick |  | left out | only the controls that take a click have these events here (a section, a line or a bare rectangle has none) |
| OnGotFocus |  | left out | not carried yet (no equivalent behaviour here) |
| OnLostFocus |  | left out | not carried yet (no equivalent behaviour here) |
| OnDblClick |  | left out | only the controls that take a click have these events here (a section, a line or a bare rectangle has none) |
| OnMouseDown |  | left out | only the controls that take a click have these events here (a section, a line or a bare rectangle has none) |
| OnMouseUp |  | left out | only the controls that take a click have these events here (a section, a line or a bare rectangle has none) |
| OnMouseMove |  | left out | only the controls that take a click have these events here (a section, a line or a bare rectangle has none) |
| OnKeyDown |  | left out | not carried yet (no equivalent behaviour here) |
| OnKeyUp |  | left out | not carried yet (no equivalent behaviour here) |
| OnKeyPress |  | left out | not carried yet (no equivalent behaviour here) |
| OnEnter |  | left out | not carried yet (no equivalent behaviour here) |
| OnExit |  | left out | not carried yet (no equivalent behaviour here) |
| ControlTipText |  | had |  |
| TabIndex | 7 | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| TabStop | True | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| StatusBarText |  | left out | does not apply to this kind of control here (this kind of control has no tab stop and no status bar text of its own here) |
| ShortcutMenuBar |  | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| HelpContextId | 0 | left out | menus, toolbars and help files: BaseCraft has its own ribbon and shortcut menus, none custom per form |
| SmartTags |  | left out | removed or not used by BaseCraft (no smart tags, no AutoCorrect, the filter lists are the field’s) |
| Tag |  | had |  |
| Section | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| InSelection | True | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| Layout | 2 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| LayoutID | 2 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| RowEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnStart | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |
| ColumnEnd | 0 | left out | run-time or design-time internal of the object model of Access, not a saved setting here (Name and Visible are fields of the control itself) |

## Macro actions

| Access action | BaseCraft | Note |
|---|---|---|
| GoToPage | added | the first control of a page of the form; the pages are cut by the Page Break controls of the form (Right and Down are accepted and ignored) |
| BrowseTo | left out | needs a Navigation control with a target form that macros can set: the Navigation control here has its tabs but no target property for a macro to change |

## Totals

Access properties listed: 1592; already had: 731; added by this batch: 90; left out: 771 (each with its reason above).

## Behaviour decisions of the batch

Where each comes from: **measured** (hidden Access), **documented** (Microsoft's documentation), **judgement**.

- Order of the events of a form: Open, Load, Resize, Activate, Current; Unload, Deactivate, Close (documented). For a key: On Key Down, On Key Press, Before Insert, On Dirty, On Change, On Key Up (On Key Down before On Dirty: measured by an earlier batch; the rest documented).
- On Timer never runs inside another event nor while a box is open (documented: Access raises no event while a message box is open); a tick that finds the previous one still running is dropped, and so is every mouse move but the latest (judgement: a slow handler must not pile up). A hidden tab keeps its timer going; a closed form stops it (documented).
- KeyCode = 0 swallows a key and its On Key Press, KeyAscii = 0 swallows the character, another KeyAscii types that character (documented). The form sees the key first only with Key Preview = Yes. Limit: the key is held for its events only when the form has an On Key Press or Key Preview with On Key Down; a control's On Key Down alone runs after the key has acted (as before this batch), because holding that key broke the order of fast typing in the input queue of batch 3 (K65 K66 before On Dirty); KeyCode = 0 there is not honoured.
- What a text box accepts (measured, French region): `12,5 €`, `€12,5`, `(5)`, `5-`, `10 %`, `1e3`, `- 5` in a number field; `1/2`, `5 mars 2026`, `mar 5`, `5-mars-2026`, `05.03.2026`, `14h30` in a date field; two-digit years 00-49 are 20xx, 50-99 are 19xx. A foreign currency symbol or a code (`$12`, `12,5 EUR`) is refused. Access also refuses `12.5` in a French number field; it is still accepted here.
- A Limit To List combo box whose source has more than 5,000 rows asks the source about a text that is not in the rows read, and takes the bound value of the row it finds (measured behaviour of Access: it checks the whole source). The list itself still shows the first 5,000 rows; loading more as one scrolls is not done.
- Status Bar Text of the control that has the focus (else its field's Description) is shown in the status bar while the focus is in the form (documented).
- Recordset Type Snapshot makes the form read-only (documented); Dynaset (Inconsistent Updates) behaves as Dynaset.
- Still left out (batch 14): Moveable, Fit To Screen, Separator Characters, Triple State, control-level On Undo and On Dirty (in the catalogue and carried by the import, no run-time effect); file hyperlinks; BrowseTo and the Navigation control.

### Batch 14 (properties and events of forms and controls)

- Run-time properties (Python `form.x = ..`, `control.x = ..`, macro SetValue) follow one table: Timer Interval, Key Preview, Recordset Type, Filter On Load, Order By On Load, List Rows, List Width, Auto Expand, Auto Tab, Style, Multi Row, Tab Fixed Width and Height, Multi Select (judgement: which are settable at run time). A value set by code is kept until the form closes. SetProperty keeps Access's closed list.
- Multi Select: keys and mouse as Access (Simple toggles, Extended: click picks one, Ctrl toggles, Shift picks a range) (documented, not measured here). A list box beyond 5,000 rows now loads the next rows as one scrolls, and a bound value stored beyond the first rows shows its text (judgement on the page size: same as the first read).
- Hyperlinks: opening a link is active content: nothing opens while content is not enabled (the banner shows); web and mail addresses go through the one existing check and the once-per-address question; a file address is not opened, on purpose (a base's author must not start a program).
- Measured in hidden Access (macros as handlers, driven by code, French Access 16, 2026-12-08): opening a bound form gives Open, Load, Resize, Activate, Current, then Enter and Got Focus of the first control; moving to the next record gives Exit, Lost Focus (old control), Current, Enter, Got Focus; closing gives Exit, Lost Focus, Unload, Deactivate, Close; the first change of a new record gives Before Insert, its save gives Before Update, After Update, After Insert; a refused save (duplicate key) gives Before Update then an error with no After Update; Undo gives On Undo. Setting a value by code raised no On Dirty, no control On Change and no control Before/After Update (those belong to the user's typing, which cannot be driven without SendKeys). Not compared against BaseCraft by an end-to-end run, so any difference is still to be found; a timer during typing was not measured.
- Not done: a control's On Key Down alone cannot swallow its key (KeyCode = 0), see the limit above: holding that key reorders fast typing in batch 3's input queue, which is being rewritten.
