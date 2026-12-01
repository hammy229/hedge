// Jira wiki markup to plain reading text, for the demo page only. The sample issues keep
// their raw descriptions for triage (that is what the Jira app reads); this only changes
// what a visitor sees, so "h6. Overview" and "!shot.png|thumbnail!" don't look broken.

const EDGE_BEFORE = '(^|[\\s(\\[])';
const EDGE_AFTER = '(?=$|[\\s.,;:!?)\\]])';
const emphasis = (mark) => new RegExp(`${EDGE_BEFORE}\\${mark}(\\S(?:[^${mark}\\n]*?\\S)?)\\${mark}${EDGE_AFTER}`, 'gm');

export function readable(text) {
  if (!text) return '';
  return text
    .replace(/^h[1-6]\.[ \t]+/gm, '')
    .replace(/^bq\.[ \t]+/gm, '')
    .replace(/![^!\s|][^!\n]*?(?:\|[^!\n]*)?!/g, '(image)')
    .replace(/\{(?:code|noformat|quote|panel|color)(?::[^}]*)?\}/g, '')
    .replace(/\{\{([^}\n]+)\}\}/g, '$1')
    .replace(/\[([^|\]\n]+)\|[^\]\n]+\]/g, '$1')
    .replace(/\[((?:https?|mailto):[^\]\s]+)\]/g, '$1')
    .replace(/^\*+\s+/gm, '• ')
    .replace(emphasis('*'), '$1$2')
    .replace(emphasis('_'), '$1$2');
}
