// The Python members BaseCraft's objects offer, one source for the VBA converter and the editor's completions (spec 5.4, 5.7).
// A name here that Python does not back yet is implemented by Task 10 of the VBA plan: this table is its contract.

import { RUNTIME_CONTROL_PROPS, RUNTIME_FORM_PROPS } from '../design/runtime-props'

/** `RecordSource` -> `record_source`, `EOF` -> `eof`, `ForeColor` -> `fore_color`. */
export const snake = (s: string): string => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').toLowerCase()
export const vbaMember = (vba: string): string => snake(vba)

/** Control properties (`Control._PROPS`) and the list / combo ones of 5.4. */
export const CONTROL_PROPS: readonly string[] = ['name', 'form', 'value', 'text', 'visible', 'enabled', 'locked', 'caption', 'fore_color', 'back_color', 'left', 'top', 'width', 'height',
  'row_source', 'list_count', 'list_index', ...RUNTIME_CONTROL_PROPS.map(snake), 'items_selected']
export const CONTROL_METHODS: readonly string[] = ['requery', 'set_focus', 'column', 'selected']
export const FORM_PROPS: readonly string[] = ['name', 'record_source', 'filter', 'filter_on', 'order_by', 'order_by_on', 'caption', 'data_entry', 'open_args', 'dirty', 'new_record',
  'recordset', 'recordset_clone', 'bookmark', 'parent', ...RUNTIME_FORM_PROPS.map(snake)]
/** The `Form` methods of src/python/basecraft/objects.py, plus `refresh`. */
export const FORM_METHODS: readonly string[] = ['requery', 'go_to_record', 'go_to_control', 'save_record', 'undo_record', 'delete_record', 'refresh_record',
  'apply_filter', 'show_all_records', 'refresh']
/** The `Recordset` members of src/python/basecraft/data.py plus the DAO ones of 5.4. */
export const RECORDSET_MEMBERS: readonly string[] = ['eof', 'bof', 'record_count', 'move_first', 'move_last', 'move_next', 'move_previous', 'edit', 'add_new',
  'update', 'cancel_update', 'delete', 'find_first', 'find_next', 'find_previous', 'find_last', 'move', 'seek', 'clone', 'open_recordset', 'absolute_position',
  'type', 'filter', 'sort', 'index', 'last_modified', 'no_match', 'bookmark', 'close', 'fields']
