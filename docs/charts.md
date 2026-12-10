# Charts

A **chart** is a control that draws the result of a grouped query: totals of a field by category, optionally split by a second field. It lives on a form or a report, is saved with it, takes its colors from the object's theme (see [Themes](themes.md)) and is printed in the report PDF.

## Insert Modern Chart

In the **Design** tab of a form or a report, **Insert Modern Chart** opens a menu of chart families. Pick a type, then draw the control on the form or report. Nothing is added until you draw. The **Chart Settings** pane opens on the right as soon as a chart is selected (also **Design > Tools > Chart Settings**).

| Family | Types |
|---|---|
| Column | clustered, stacked, 100 % stacked |
| Bar | clustered, stacked, 100 % stacked |
| Line | line, stacked, 100 % stacked |
| Area | clustered, stacked, 100 % stacked |
| Pie | pie |
| Radar | radar, filled radar |
| Combo | combo (each series is a column, a line or an area) |
| Newer types | Doughnut, Arc, Funnel, Scatter, Bubble, Box and Whisker, Pareto, Waterfall, Word Cloud (each listed directly, see [Newer chart types](#newer-chart-types)) |

That is 25 types in all. The type can be changed later in the Property Sheet (*Chart type*) without losing the data settings.

In a database opened read-only the pane opens and shows the settings, but nothing can be changed.

## Chart Settings: Data tab

- **Data Source**: a table or a query (radios *Tables*, *Queries*, *Both*, then the list). Left empty, the chart uses the record source of its own form or report.
- **Axis (category)**: tick one or more fields. With several fields, each combination is one category, labelled `A / B`. When the first axis field is a date, a **Date grouping** list appears: *none*, *year* (`2026`), *quarter* (`2026-Q1`), *month* (`2026-03`) or *day* (`2026-03-15`). Grouping is done by the query and sorts chronologically.
- **Legend (series)**: pick one field, or none. Each value of that field becomes a series. A pie ignores the legend and draws one slice per axis category (so do Doughnut, Arc, Funnel, Box and Whisker, Pareto and Waterfall: see below).
- **Values (Y axis)**: tick the fields to plot. Click a value's label to pick its aggregate: *None*, *Sum*, *Average*, *Minimum*, *Maximum* or *Count*. The default is *Sum*.

Series are named `SumOf<Field>`, `AvgOf<Field>`, `MinOf<Field>`, `MaxOf<Field>` and `CountOf<Field>` (these prefixes stay in English in every language, as in Access). With a Legend field, series carry the legend values instead.

**None** plots each record as it is (no grouping), in source order: a category that repeats is drawn once per record, not added up. If *None* is mixed with other aggregates in the same chart, it acts as *Sum*.

## Chart Settings: Format tab

The Format tab edits one **data series** at a time, chosen in the list at the top (the series are the chart's Values):

- **Full name**: replaces the default series name (tooltips, axis titles, trendline names). Not used with a Legend field, nor on a pie or radar.
- **Series type** (Combo only): *Column*, *Line* or *Area*.
- **Plot series on**: *Primary* or *Secondary* axis. A second value axis appears on the right as soon as one series is secondary.
- **Series fill color** and **Series border color**: theme colors or any color.
- **Show data label**.
- **Trendline options**: *None*, *Linear*, *Exponential*, *Logarithmic*, *Polynomial*, *Power*, *Moving average*, and a trendline name. A trendline is drawn as an extra dashed series, `Name (Linear)` by default.
- **Line options** (line, area and combo): width, style (solid, dashed, dotted), markers, and how missing values are drawn (gap, as zero, connected).

Every change is one step of Ctrl+Z. Controls that have no effect on the current chart (Full name, fill, border, data labels, trendline and Line options with a Legend field; the same on a pie or radar where they do not apply) are disabled with a short hint (see the limits below).

## Sort and limit (Data tab)

- **Sort categories by**: *as the source gives them* (the default, what 0.9.1 documents do), *value, largest first*, *value, smallest first*, *name, A to Z*, *name, Z to A*. The value of a category is its total over all the series. Stored as the `ChartSort` property.
- **Show only the first N categories** (0 = all): keeps the N categories of the largest total, then orders them as chosen. Stored as `ChartTop`. Access's own pane has neither setting; they are here in the same style.
- Both apply to the grouped types. They do nothing to a Waterfall (its running total depends on the order) nor to Scatter, Bubble and Box and Whisker (raw records).

## Reading a chart

- **Category names**: every name is written when it fits, by wrapping at spaces, then by turning the names 45 or 90 degrees; when even that is not enough, one name in k is written, regularly, and the others appear in the tooltip. The rule uses the real size of the chart, so a chart that is larger in print shows more names than on screen.
- **Numbers and dates** are written in the region of the settings, as the datasheet writes them. Data labels, the tooltip and the axis follow the *Value axis format* property when it is set, else the **Format** and **Decimal places** of the source field (a counted field is a whole number). A number nobody formatted is grouped with at most two decimals. A date axis without grouping shows a short date, with the time only when there is one.
- **Pie, Doughnut and Arc** labels sit outside the chart, joined by a line, with the name and the percent. A small slice shows decimals (`0.3%`); `0%` is written only for a value that is zero. A negative value cannot be a slice and is left out.
- **Axis titles** are placed beyond the graduations, however wide the numbers are. The legend takes as many rows as its names need.
- **Gridlines** (*Gridlines* in the Format tab, `ChartGridlines`) and the **font** of the legend and of each axis (`LegendFontName`, `AxisXFontName`, `AxisFontName`, `AxisSecFontName`) are properties of the chart.
- **Colors follow what the chart sits on**: on a form whose card is light in dark mode (or the reverse) the text of the chart stays readable. A printed report is always drawn on white.

## When nothing is drawn

The chart says why instead of staying empty: *no source*, *the source or a field was not found* (it was deleted or renamed), *the data could not be read*, *no data*, and, for Pie, Doughnut, Arc, Funnel and Word Cloud, *this type shows positive values only* when every value is zero or negative. The printed report writes the same sentence in the frame.

## Charts in subreports

A chart inside a subreport prints, linked to the record of the main report: it reads the records whose **Link Child Fields** (those of the subreport control) equal the **Link Master Fields** of the main record, so a subreport in a group header gives one chart per group. The chart's source must have the Link Child fields.

## Newer chart types

Nine more types are listed after Combo in **Insert Modern Chart**. In Design view, a chart with no source or no fields draws a fixed sample of its type.

| Type | Data it needs |
|---|---|
| Doughnut | One Axis field (one slice per category) and one Value; a hole whose size is set by *Doughnut hole size (%)* (default 55 %) |
| Arc | Same data as Doughnut, drawn as a half-doughnut: the slices start at the left, run over the top in category order and end at the right. There is no total in the centre |
| Funnel | One Axis field and one Value: one stage per category, sorted from the largest value to the smallest |
| Scatter | A **numeric first Axis field** is the X value, the first Value is Y. One point per record (no grouping, no aggregate menu); a Legend field splits the points in series |
| Bubble | Like Scatter, plus a second Value that sets the bubble size (area proportional to the value; *Largest bubble size (px)* sets the largest diameter) |
| Box and Whisker | One Axis field (the group) and one Value, read from the **raw records**: one box per group. Quartiles use the exclusive median method (Excel's default); whiskers reach the farthest values within 1.5 x the interquartile range; values beyond are drawn as outlier points |
| Pareto | One Axis field and one Value: bars sorted from largest to smallest and a **cumulative %** line on a right axis fixed at 0 to 100 |
| Waterfall | One Axis field and one Value per category (a step: increase or decrease, with a running total). A final **Total** bar can be switched off (*Show waterfall total*); there are no per-category subtotals. The colours for *Increase*, *Decrease* and *Total* can be changed (defaults: accent 1, 2, 3 of the theme) |
| Word Cloud | One Axis field (the words) and one Value (their weight; the rows of one word are added up). The heaviest word is the biggest and sits in the middle; a word that does not fit in the frame is left out. A value of zero or less is not drawn |

Notes:

- Scatter and Bubble use **only the first Axis field**, and it must be a number. Text values are ignored (the chart shows a hint asking for a numeric field); a **Date** X is not supported in this version.
- Box and Whisker, Scatter and Bubble work on records, not on aggregates: at most **5000 records** are read, in a fixed order, so the same data always gives the same chart.
- The **Legend** setting is ignored by Doughnut, Arc, Funnel, Box and Whisker, Pareto and Waterfall (each draws one series).
- A Waterfall step is the sum of the Value for the category; a running total that crosses zero is drawn correctly (the bar spans the zero line).
- Scatter and Bubble have **no trendline** in this version.

### Which format options apply

The Property Sheet **Format** tab and the Chart Settings **Format** tab show only what the type uses. A hidden row keeps its value, and it comes back when you switch to a type that uses it.

| Type | Rows shown besides the frame (type, background, border), title and subtitle |
|---|---|
| Pie, Radar | Legend. **No axis rows** (they had no effect; hidden since this version) |
| Doughnut, Arc | Legend, *Doughnut hole size (%)* |
| Funnel | Legend |
| Scatter | Axis titles, axis fonts, value axis range, format and units (these act on the vertical Y axis; the X axis is automatic); Legend only with a Legend field |
| Bubble | Same as Scatter, plus *Largest bubble size (px)* |
| Box and Whisker | Axis titles, axis fonts, value axis rows; no Legend |
| Pareto | Legend, axis titles, axis fonts, value axis rows; of the secondary axis only its title and font (the 0-100 % range is fixed) |
| Waterfall | Legend, axis titles, axis fonts, value axis rows, *Show waterfall total* and the three colours |

In the Chart Settings Format tab (per series): Doughnut, Arc and Funnel have no fill, border, labels or trendline; Scatter and Bubble have fill, border and labels (not with a Legend field) but no trendline; Box and Whisker has fill and border; Pareto has fill, border and labels for its bars; Waterfall has labels and the colour rows instead of the fill, and no border. Disabled controls stay visible with a short hint.

## Property Sheet

Select the chart and open the Property Sheet. The **Format** tab has the chart's own rows:

- *Chart type*, the title and subtitle with their on/off switches, *Has legend*, *Legend position*, *Has axis titles* with the horizontal and vertical axis titles;
- font size and color for the title, subtitle, legend and axes; only the title also has a font name;
- *Value axis format*, *Value axis range* (*Auto* or *Manual*, with minimum and maximum), *display units* (hundreds, thousands, millions, billions), and the same rows for the **secondary axis**;
- *Background style* (*Normal* or *Transparent*), background color, border style, border color and border width.

The **Data** rows (source, axis, *Date grouping*, *Legend (series)*, values and series) are shown as a read-only summary: they are edited in Chart Settings.

## Link Master/Child

Like a subform, a chart in a **form** can follow the current record: set **Link Master Fields** (fields of the form's record) and **Link Child Fields** (fields of the chart's source). The chart then draws only the rows whose child fields equal the master fields of the current record. Values travel as query parameters, so a quote in a name is only a value.

- On a record with no matching rows the chart shows a placeholder.
- On a new record (no master value) the chart is empty.
- The two lists must have the same number of fields, otherwise the chart shows the message "Link Master/Child fields do not match".
- The link rows exist for charts on **forms** only (a report chart does not show them).
- The chart is drawn again after the record is saved and on **Requery** (Shift+F9, or the `Requery` macro action; F5 is the record-number box, not Requery).
- Name AutoCorrect follows renames of the fields in `ChartSource`, `ChartAxis`, `ChartLegend`, `ChartValues`, `ChartSeries` and in the link fields.

## Charts in reports and PDF

A chart is drawn in the report's Design, Layout and Print Preview views and in the PDF. The printed chart is **deterministic**: the same data gives the same SVG, byte for byte, so two exports of the same report match. The report's Layout view, Print Preview and the PDF always use the **light palette** of the theme and the embedded fonts (a non-portable font prints as Liberation Sans), whatever the app's dark mode. The report **Design** view and forms follow the app's light or dark mode.

Copy a chart from a form and paste it into a report (or the other way round): the settings travel with it.

## Limits and differences from Access

- At most **5000 points** are drawn; beyond that a hint tells you the chart is truncated.
- A chart source written as a `UNION` query (typed as the source of the form or chart) cannot be read (the chart says the data could not be read): save the UNION as a query and use that query as the source.
- Series keep the English default names (`SumOfValue`, `CountOfSer`) in a French interface: measured in French Access 365, whose modern chart writes `CountOfSer` too.
- In **Continuous Forms** every row shown draws its own chart (its own data when the chart is linked by Link Master/Child), read when the row comes into view.
- At most **8 Axis fields**, **1 Legend field** and **16 Values**.
- *None* mixed with other aggregates acts as *Sum*.
- With a **Legend** field only the **first Value** is plotted. Per-series Full name, fill, border, data labels, trendline and Line options (width, style, markers, missing values) do not apply (they are disabled); the series type and axis of the first Value do. A Legend with a secondary axis puts **all** series on the secondary axis.
- A **pie** draws only the first Value (and ignores the Legend field); so do the newer types except Scatter and Bubble (Bubble also uses the second Value as the size). A **radar** draws a missing value as 0.
- The **secondary axis** is ignored for stacked charts and for horizontal bars (and has no meaning for pie and radar).
- *Background style* defaults to **transparent** (Access: Standard).
- *Value axis format* is a Format string (`#,##0`, `0.00`, `$#,##0`, `0%`...), written by the Format function in the region of the settings. A format that writes no digit is ignored. A manual range whose minimum is not below its maximum is ignored.
- **100 % types**: each category's total is the sum of the absolute values and each share keeps its sign; the value axis is fixed at 0 to 100 % (down to -100 % if a value is negative) and the tooltip shows the real value. *Value axis format* and the manual range are ignored on 100 % charts.
- The moving average has period 2 and the polynomial trendline degree 2. Every trendline needs at least 2 points (polynomial: 3). Logarithmic, exponential and power trendlines need every value to be positive; otherwise no trendline is drawn.
- **Trendlines are not drawn** on stacked charts, horizontal bars, pie, radar, nor with a Legend field, and the newer types have none (a trendline on Scatter and Bubble would be a later addition).
- A **radar** with negative values widens its scale below zero.
- A save in a **subform** does not redraw the chart of the main form: press **Requery** (Shift+F9).
- A chart directly on a **report** has no Link Master/Child (it draws the whole source); inside a **subreport** it is linked through the subreport's own link fields (see above).
- The **tooltip** exists on screen only, never in print.
- A database that contains charts needs **this version of BaseCraft or a newer one** (the file format number is unchanged; an older BaseCraft cannot read the chart control). A database that holds one of the newer types and is opened by an **F4 build** (before these types) shows that chart as a **column chart**; nothing is lost while the chart is not edited there, and it draws correctly again in this version.

## Command line

- `basecraft-cli charts FILE.basecraft` (see [the command-line guide](command-line.md)) lists the charts of a database as JSON: the object (kind and name), the control, the chart type and the source.
- `form.create` and `report.create` accept `chart` controls in their `doc` only with `layout: 'doc'`, through `basecraft-cli script SPEC.json FILE`. The same checks as the app apply: an unknown field, an unknown `ChartType`, a `ChartValues` entry without a field, a malformed `ChartSeries` entry (or one whose field is not in `ChartValues`) or an invalid format property (`ChartBorderStyle`, `AxisUnits`, `AxisSec*`...) is refused with a message that names the control. A refusal exits with code 1, a usage error (missing or invalid spec file, missing database) with code 2. `LinkMasterFields` and `LinkChildFields` are accepted without any check.

## Bundle size

Charts use Apache ECharts 6.1.0 (and its rendering library zrender), bundled with the application; nothing is loaded from the network. Only the chart modules BaseCraft needs are included. Measured with esbuild, the module set (`src/shared/chart/echarts.ts`, bundled and minified on its own) weighs about **600 KB**; the newer types (scatter, box and funnel modules) added about **49 KB** to the renderer build on disk, which is not minified, so the files on disk are larger. The licences (Apache-2.0 and BSD-3-Clause) are listed in the licences file shipped with the application.
