// A field as DAO's Field object describes it: `Type` (the dbXxx constant) and `Size`, from BaseCraft's field type. Pure.
import type { FieldType, NumberSize } from '../field-types'

const NUMBER: Record<NumberSize, [number, number]> = { byte: [2, 1], integer: [3, 2], longInteger: [4, 4], single: [6, 4], double: [7, 8], decimal: [20, 17] }

/** [DAO Type, DAO Size]: dbBoolean 1, dbByte 2, dbInteger 3, dbLong 4, dbCurrency 5, dbSingle 6, dbDouble 7, dbDate 8, dbText 10, dbMemo 12, dbDecimal 20, dbAttachment 101. */
export function daoField(type: FieldType, props: { size?: number; numberSize?: NumberSize } = {}): { daoType: number; size: number } {
  switch (type) {
    case 'autoNumber': return { daoType: 4, size: 4 }
    case 'shortText': return { daoType: 10, size: props.size ?? 255 }
    case 'longText': case 'hyperlink': return { daoType: 12, size: 0 }
    case 'number': { const [daoType, size] = NUMBER[props.numberSize ?? 'longInteger']; return { daoType, size } }
    case 'currency': return { daoType: 5, size: 8 }
    case 'dateTime': return { daoType: 8, size: 8 }
    case 'yesNo': return { daoType: 1, size: 1 }
    case 'attachment': return { daoType: 101, size: 0 }
    default: return { daoType: 12, size: 0 }
  }
}
