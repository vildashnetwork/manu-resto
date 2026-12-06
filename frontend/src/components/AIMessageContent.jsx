import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';
import { fcfa } from '../utils';
import { colors, radius } from '../theme';

const SERIES = [
  { key: 'sales', label: 'Sales', color: colors.forest },
  { key: 'cashCollected', label: 'Cash collected', color: colors.gold },
  { key: 'expenses', label: 'Expenses', color: colors.danger },
];

function smoothPath(points) {
  if (!points.length) return '';
  let path = `M ${points[0].x} ${points[0].y}`;
  for (let index = 0; index < points.length - 1; index += 1) {
    const current = points[index];
    const next = points[index + 1];
    const middleX = (current.x + next.x) / 2;
    const middleY = (current.y + next.y) / 2;
    path += ` Q ${current.x} ${current.y} ${middleX} ${middleY}`;
  }
  const last = points[points.length - 1];
  return `${path} T ${last.x} ${last.y}`;
}

function BusinessTrendChart({ chart }) {
  const [width, setWidth] = useState(0);
  const points = Array.isArray(chart.points) ? chart.points : [];
  if (!points.length) return null;

  const maxValue = Math.max(1, ...points.flatMap((point) => SERIES.map((series) => Number(point[series.key]) || 0)));
  const chartHeight = 142;
  const top = 12;
  const bottom = 22;
  const left = 42;
  const right = 10;
  const innerWidth = Math.max(1, width - left - right);
  const innerHeight = chartHeight - top - bottom;
  const makeSeriesPoints = (key) => points.map((point, index) => ({
    x: left + (points.length === 1 ? innerWidth / 2 : (index / (points.length - 1)) * innerWidth),
    y: top + innerHeight - ((Number(point[key]) || 0) / maxValue) * innerHeight,
  }));
  const labelIndexes = [...new Set([0, Math.floor((points.length - 1) / 2), points.length - 1])];

  return (
    <View style={styles.chartCard}>
      <View style={styles.chartHeading}>
        <View>
          <Text style={styles.chartTitle}>Business trend</Text>
          <Text style={styles.chartSubtitle}>{chart.period === '7_days' ? 'Last 7 days' : 'Last 30 days'} · daily totals</Text>
        </View>
        <View style={styles.chartIcon}><Text style={styles.chartIconText}>↗</Text></View>
      </View>
      <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
        {width > 0 ? (
          <Svg width={width} height={chartHeight}>
            {[0, 0.5, 1].map((fraction) => {
              const y = top + innerHeight * fraction;
              return <Line key={fraction} x1={left} x2={width - right} y1={y} y2={y} stroke={colors.line} strokeWidth="1" />;
            })}
            <SvgText x={left - 6} y={top + 4} textAnchor="end" fill={colors.faint} fontSize="9">
              {maxValue >= 1000 ? `${(maxValue / 1000).toFixed(maxValue % 1000 === 0 ? 0 : 1)}k` : maxValue}
            </SvgText>
            <SvgText x={left - 6} y={top + innerHeight + 4} textAnchor="end" fill={colors.faint} fontSize="9">0</SvgText>
            {SERIES.map((series) => {
              const seriesPoints = makeSeriesPoints(series.key);
              return (
                <React.Fragment key={series.key}>
                  <Path d={smoothPath(seriesPoints)} fill="none" stroke={series.color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                  {seriesPoints.filter((_, index) => labelIndexes.includes(index)).map((point, index) => (
                    <Circle key={`${series.key}-${index}`} cx={point.x} cy={point.y} r="3.5" fill="#fff" stroke={series.color} strokeWidth="2" />
                  ))}
                </React.Fragment>
              );
            })}
            {labelIndexes.map((index) => {
              const point = points[index];
              const x = left + (points.length === 1 ? innerWidth / 2 : (index / (points.length - 1)) * innerWidth);
              return (
                <SvgText key={point.date} x={x} y={chartHeight - 4} textAnchor="middle" fill={colors.muted} fontSize="9">
                  {point.label}
                </SvgText>
              );
            })}
          </Svg>
        ) : null}
      </View>
      <View style={styles.legend}>
        {SERIES.map((series) => (
          <View key={series.key} style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: series.color }]} />
            <Text style={styles.legendText}>{series.label}</Text>
          </View>
        ))}
      </View>
      <View style={styles.chartTotals}>
        {SERIES.map((series) => {
          const value = points.reduce((sum, point) => sum + (Number(point[series.key]) || 0), 0);
          return (
            <View key={series.key} style={styles.chartTotalItem}>
              <Text style={[styles.chartTotalValue, { color: series.color }]}>{fcfa(value)}</Text>
              <Text style={styles.chartTotalLabel}>{series.label}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function renderInline(text, keyPrefix = 'inline') {
  const tokenPattern = /(\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|`[^`]+`|\*[^*]+\*|_[^_]+_|\[[^\]]+\]\([^)]+\))/g;
  return String(text).split(tokenPattern).filter(Boolean).map((token, index) => {
    const key = `${keyPrefix}-${index}`;
    if (token.startsWith('**') || token.startsWith('__')) {
      return <Text key={key} style={styles.strong}>{renderInline(token.slice(2, -2), key)}</Text>;
    }
    if (token.startsWith('~~')) {
      return <Text key={key} style={styles.strikethrough}>{renderInline(token.slice(2, -2), key)}</Text>;
    }
    if (token.startsWith('`')) return <Text key={key} style={styles.inlineCode}>{token.slice(1, -1)}</Text>;
    if (token.startsWith('*') || token.startsWith('_')) {
      return <Text key={key} style={styles.emphasis}>{renderInline(token.slice(1, -1), key)}</Text>;
    }
    const link = token.match(/^\[([^\]]+)\]\([^)]+\)$/);
    if (link) return <Text key={key} style={styles.linkText}>{link[1]}</Text>;
    return <Text key={key}>{token}</Text>;
  });
}

function isTableSeparator(line) {
  const cells = line.trim().replace(/^\||\|$/g, '').split('|');
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.trim()));
}

function tableCells(line) {
  return line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());
}

function isBlockStart(lines, index) {
  const line = lines[index] || '';
  return /^#{1,6}\s/.test(line)
    || /^\s*([-*+]|\d+[.)])\s+/.test(line)
    || /^\s*>/.test(line)
    || /^\s*(```|~~~)/.test(line)
    || /^\s*(---+|\*\*\*|___)\s*$/.test(line)
    || (line.includes('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1]));
}

function MarkdownTable({ rows }) {
  const [width, setWidth] = useState(0);
  const columnCount = Math.max(1, ...rows.map((row) => row.length));
  const cellWidth = Math.max(104, Math.floor((width || 320) / Math.min(columnCount, 3)));
  return (
    <View style={styles.tableFrame} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <ScrollView horizontal showsHorizontalScrollIndicator nestedScrollEnabled>
        <View>
          {rows.map((row, rowIndex) => (
            <View key={`row-${rowIndex}`} style={[styles.tableRow, rowIndex === 0 && styles.tableHeaderRow, rowIndex > 0 && rowIndex % 2 === 0 && styles.tableAlternateRow]}>
              {Array.from({ length: columnCount }, (_, columnIndex) => (
                <View key={`cell-${columnIndex}`} style={[styles.tableCell, { width: cellWidth }]}>
                  <Text selectable style={[styles.tableText, rowIndex === 0 && styles.tableHeaderText]}>
                    {renderInline(row[columnIndex] || '', `table-${rowIndex}-${columnIndex}`)}
                  </Text>
                </View>
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

function MarkdownContent({ content }) {
  const lines = String(content || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }

    if (/^\s*(```|~~~)/.test(line)) {
      const fence = line.trim().slice(0, 3);
      const codeLines = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith(fence)) {
        codeLines.push(lines[index]);
        index += 1;
      }
      index += 1;
      blocks.push(
        <ScrollView key={`code-${index}`} horizontal style={styles.codeBlock}>
          <Text selectable style={styles.codeText}>{codeLines.join('\n')}</Text>
        </ScrollView>,
      );
      continue;
    }

    if (line.includes('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
      const rows = [tableCells(line)];
      index += 2;
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) {
        rows.push(tableCells(lines[index]));
        index += 1;
      }
      blocks.push(<MarkdownTable key={`table-${index}`} rows={rows} />);
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      const level = heading[1].length;
      blocks.push(
        <Text key={`heading-${index}`} selectable style={[styles.heading, level > 2 && styles.subheading]}>
          {renderInline(heading[2], `heading-${index}`)}
        </Text>,
      );
      index += 1;
      continue;
    }

    if (/^\s*(---+|\*\*\*|___)\s*$/.test(line)) {
      blocks.push(<View key={`rule-${index}`} style={styles.horizontalRule} />);
      index += 1;
      continue;
    }

    if (/^\s*>/.test(line)) {
      const quoteLines = [];
      while (index < lines.length && /^\s*>/.test(lines[index])) {
        quoteLines.push(lines[index].replace(/^\s*>\s?/, '').trim());
        index += 1;
      }
      blocks.push(
        <View key={`quote-${index}`} style={styles.quoteBlock}>
          <Text selectable style={styles.quoteText}>{renderInline(quoteLines.join(' '), `quote-${index}`)}</Text>
        </View>,
      );
      continue;
    }

    const listMatch = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.+)$/);
    if (listMatch) {
      const ordered = /^\d/.test(listMatch[2]);
      const items = [];
      while (index < lines.length) {
        const itemMatch = lines[index].match(/^(\s*)([-*+]|\d+[.)])\s+(.+)$/);
        if (!itemMatch || /^\d/.test(itemMatch[2]) !== ordered) break;
        items.push({ indent: itemMatch[1].length, marker: itemMatch[2], text: itemMatch[3] });
        index += 1;
      }
      blocks.push(
        <View key={`list-${index}`} style={styles.listBlock}>
          {items.map((item, itemIndex) => (
            <View key={`item-${itemIndex}`} style={[styles.listItem, { marginLeft: Math.min(item.indent, 4) * 10 }]}>
              <Text style={styles.listMarker}>{ordered ? `${item.marker} ` : '•'}</Text>
              <Text selectable style={styles.messageText}>{renderInline(item.text, `list-${index}-${itemIndex}`)}</Text>
            </View>
          ))}
        </View>,
      );
      continue;
    }

    const paragraph = [];
    while (index < lines.length && lines[index].trim() && !isBlockStart(lines, index)) {
      paragraph.push(lines[index].trim());
      index += 1;
    }
    if (!paragraph.length) {
      paragraph.push(line.trim());
      index += 1;
    }
    blocks.push(
      <Text key={`paragraph-${index}`} selectable style={styles.messageText}>
        {renderInline(paragraph.join(' '), `paragraph-${index}`)}
      </Text>,
    );
  }

  return <View style={styles.markdown}>{blocks}</View>;
}

export default function AIMessageContent({ content, charts = [] }) {
  return (
    <View style={{ width: '100%' }}>
      <MarkdownContent content={content} />
      {charts.map((chart, index) => <BusinessTrendChart key={`${chart.type}-${index}`} chart={chart} />)}
    </View>
  );
}

const styles = StyleSheet.create({
  markdown: { gap: 7 },
  messageText: { color: colors.ink, fontSize: 14, lineHeight: 21 },
  strong: { fontWeight: '800', color: colors.ink },
  emphasis: { fontStyle: 'italic' },
  strikethrough: { textDecorationLine: 'line-through', color: colors.muted },
  inlineCode: { color: colors.forestDark, backgroundColor: colors.forestTint, fontSize: 12, paddingHorizontal: 3 },
  linkText: { color: colors.forest, textDecorationLine: 'underline' },
  heading: { color: colors.forestDark, fontSize: 20, lineHeight: 26, fontWeight: '900', marginTop: 6 },
  subheading: { fontSize: 16, lineHeight: 22, marginTop: 4 },
  listBlock: { gap: 5, marginTop: 1, marginBottom: 2 },
  listItem: { flexDirection: 'row', alignItems: 'flex-start', gap: 7 },
  listMarker: { color: colors.forest, fontSize: 14, lineHeight: 21, minWidth: 13, fontWeight: '800' },
  quoteBlock: { borderLeftWidth: 3, borderLeftColor: colors.gold, backgroundColor: colors.goldTint, paddingHorizontal: 10, paddingVertical: 8, borderRadius: radius.sm },
  quoteText: { color: colors.muted, fontSize: 13, lineHeight: 20 },
  horizontalRule: { height: 1, backgroundColor: colors.line, marginVertical: 4 },
  codeBlock: { maxHeight: 220, padding: 10, backgroundColor: '#F3F4F2', borderRadius: radius.sm },
  codeText: { color: colors.ink, fontSize: 12, lineHeight: 18, fontFamily: 'monospace' },
  tableFrame: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, overflow: 'hidden', marginVertical: 3 },
  tableRow: { flexDirection: 'row' },
  tableHeaderRow: { backgroundColor: colors.forestTint },
  tableAlternateRow: { backgroundColor: '#F8F9F7' },
  tableCell: { minHeight: 34, justifyContent: 'center', paddingHorizontal: 9, paddingVertical: 7, borderRightWidth: 1, borderBottomWidth: 1, borderColor: colors.line },
  tableText: { color: colors.ink, fontSize: 12, lineHeight: 17 },
  tableHeaderText: { color: colors.forestDark, fontWeight: '800' },
  chartCard: { borderWidth: 1, borderColor: colors.line, backgroundColor: '#fff', borderRadius: radius.md, padding: 12, marginTop: 10, marginBottom: 8 },
  chartHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  chartTitle: { color: colors.ink, fontSize: 14, fontWeight: '900' },
  chartSubtitle: { color: colors.muted, fontSize: 10, marginTop: 3 },
  chartIcon: { width: 30, height: 30, borderRadius: 10, backgroundColor: colors.forestTint, alignItems: 'center', justifyContent: 'center' },
  chartIconText: { color: colors.forest, fontSize: 18, fontWeight: '900' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 2 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendDot: { width: 7, height: 7, borderRadius: 4 },
  legendText: { color: colors.muted, fontSize: 9 },
  chartTotals: { flexDirection: 'row', gap: 4, borderTopWidth: 1, borderTopColor: colors.line, marginTop: 10, paddingTop: 9 },
  chartTotalItem: { flex: 1 },
  chartTotalValue: { fontSize: 10, fontWeight: '900' },
  chartTotalLabel: { color: colors.faint, fontSize: 9, marginTop: 2 },
});
