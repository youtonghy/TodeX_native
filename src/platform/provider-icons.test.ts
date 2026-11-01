import { parse } from 'react-native-svg';
import { PROVIDER_ICONS } from './provider-icons';

test('every generated agent mark parses for SvgXml and takes the text colour', () => {
  for (const [key, xml] of Object.entries(PROVIDER_ICONS)) {
    const ast = parse(xml);
    expect({ key, tag: ast?.tag, children: (ast?.children.length ?? 0) > 0 }).toEqual({ key, tag: 'svg', children: true });
    expect(xml).toContain('fill="currentColor"');
    expect(xml).not.toMatch(/\s(width|height|style)=/);
  }
});
