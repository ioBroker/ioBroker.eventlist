/**
 * A value as the user of this installation reads it.
 *
 * The adapter already writes the values of the event list this way; the standing messages keep the
 * raw value, because that is data and not text, so everything that shows one has to format it here.
 *
 * @param val the raw value
 * @param isFloatComma if the comma is the decimal separator of this installation
 * @param unit unit of the value, appended the way the event list does it
 */
export function formatValue(
    val: string | number | boolean | null | undefined,
    isFloatComma: boolean,
    unit?: string,
): string {
    if (val === undefined || val === null) {
        return '';
    }
    const text = typeof val === 'number' && isFloatComma ? val.toString().replace('.', ',') : val.toString();

    return unit ? text + unit : text;
}
