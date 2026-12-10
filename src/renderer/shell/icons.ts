// Icons that lucide does not have, drawn in its style (24 x 24, strokes of currentColor).
import { createLucideIcon } from 'lucide-react';

/** Conditional Formatting: a table whose cells are coloured by their value, as Access and Excel draw it. */
export const ConditionalFormat = createLucideIcon('ConditionalFormat', [
  ['rect', { x: '10', y: '3', width: '11', height: '6', fill: '#e5484d', stroke: 'none', key: 'high' }],
  ['rect', { x: '10', y: '9', width: '7', height: '6', fill: '#f5b83d', stroke: 'none', key: 'middle' }],
  ['rect', { x: '10', y: '15', width: '4', height: '6', fill: '#46a758', stroke: 'none', key: 'low' }],
  ['rect', { x: '3', y: '3', width: '18', height: '18', rx: '2', key: 'frame' }],
  ['path', { d: 'M3 9h18M3 15h18M10 3v18', key: 'lines' }],
]);
