import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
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

export default function AIMessageContent({ content, charts = [] }) {
  return (
    <View style={{ width: '100%' }}>
      {/* Render directly with React Native Text; markdown-it pulls in Node's punycode module, which Metro cannot bundle. */}
      <Text selectable style={styles.messageText}>{content}</Text>
      {charts.map((chart, index) => <BusinessTrendChart key={`${chart.type}-${index}`} chart={chart} />)}
    </View>
  );
}

const styles = StyleSheet.create({
  messageText: { color: colors.ink, fontSize: 14, lineHeight: 21 },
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
