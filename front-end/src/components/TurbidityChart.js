import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import Svg, {
  Circle,
  Defs,
  LinearGradient,
  Stop,
  Line,
  Path,
  Text as SvgText,
} from 'react-native-svg';
import { getColors, useTheme } from '../constants/theme';
import { createChartTimeAxis } from '../services/chartTimeLabels';
import { calculateSignalScale } from '../services/sensorGraphScale';

const HEIGHT = 190;
const EDGE_INSET = 6;
const PAD = { left: 44, right: 12, top: 20, bottom: 34 };
const SIGNAL_MIN = 0;
const SIGNAL_MAX = 4095;
const POINT_SPACING = 40;
const LATEST_EDGE_THRESHOLD = 20;
const TIME_ZONE = 'Asia/Manila';

function createLinePath(points, getX, getY, maxGapMs) {
  if (!points.length) return '';

  const coordinates = points.map((point, index) => ({
    x: getX(point, index),
    y: getY(point.value),
  }));
  return coordinates
    .map((point, index) => {
      const gap = index > 0 && maxGapMs > 0 && points[index].time - points[index - 1].time > maxGapMs;
      return `${index === 0 || gap ? 'M' : 'L'} ${point.x} ${point.y}`;
    })
    .join(' ');
}

function pointKey(point) {
  return String(point.id ?? point.device_reading_id ?? `${point.time}:${point.value}`);
}

export default function TurbidityChart({
  data = [],
  unit = 'ADC',
  minValue = SIGNAL_MIN,
  maxValue = SIGNAL_MAX,
  maxGapMs = 0,
  lineColor = '#16A34A',
}) {
  const { dark } = useTheme();
  const colors = getColors(dark);
  const [width, setWidth] = useState(0);
  const [selectedKey, setSelectedKey] = useState(null);
  const [scrollOffset, setScrollOffset] = useState(0);
  const selectedKeyRef = useRef(null);
  const scrollRef = useRef(null);
  const hasPositionedInitially = useRef(false);
  const isAtLatest = useRef(true);
  const isUserScrolling = useRef(false);
  const scaleMinBound = Number.isFinite(minValue) ? minValue : SIGNAL_MIN;
  const scaleMaxBound = Number.isFinite(maxValue) && maxValue > scaleMinBound
    ? maxValue
    : SIGNAL_MAX;

  const points = useMemo(() => {
    const unique = new Map();
    data.forEach((point, index) => {
      const value = point.value === null || point.value === undefined || point.value === ''
        ? NaN
        : Number(point.value);
      const time = point.timestamp ? Date.parse(point.timestamp) : NaN;
      if (
        !Number.isFinite(value)
        || value < scaleMinBound
        || value > scaleMaxBound
        || !Number.isFinite(time)
      ) return;

      const identity = point.device_reading_id || point.reading_id || point.id;
      const key = identity === null || identity === undefined
        ? `${time}:${value}:${index}`
        : String(identity);
      const existing = unique.get(key);
      if (!existing || time >= existing.time) {
        unique.set(key, { ...point, value, time });
      }
    });
    return [...unique.values()].sort((left, right) => (
      left.time - right.time
      || String(left.device_reading_id || left.reading_id || left.id || '')
        .localeCompare(String(right.device_reading_id || right.reading_id || right.id || ''))
    ));
  }, [data, scaleMinBound, scaleMaxBound]);
  const { min: scaleMin, max: scaleMax } = useMemo(
    () => calculateSignalScale(points.map((point) => point.value), scaleMinBound, scaleMaxBound),
    [points, scaleMinBound, scaleMaxBound],
  );
  const yRange = Math.max(1, scaleMax - scaleMin);
  const yTicks = Array.from({ length: 5 }, (_, index) => scaleMax - (yRange * index) / 4);
  const latestPoint = points[points.length - 1];
  const latestPointKey = latestPoint
    ? `${pointKey(latestPoint)}:${latestPoint.value}`
    : null;

  const viewportWidth = Math.max(0, width - PAD.left);
  const plotWidth = Math.max(
    0,
    width - PAD.left - PAD.right,
    (points.length - 1) * POINT_SPACING,
  );
  const contentWidth = plotWidth + PAD.right;
  const plotHeight = HEIGHT - PAD.top - PAD.bottom;
  const timeRange = points.length > 1 ? points[points.length - 1].time - points[0].time : 0;
  const getX = (point, index) => EDGE_INSET + (Math.max(0, plotWidth - EDGE_INSET * 2) * (
    timeRange > 0
      ? (point.time - points[0].time) / timeRange
      : index / Math.max(points.length - 1, 1)
  ));
  const getY = (value) => PAD.top + EDGE_INSET + ((scaleMax - value) / yRange) * (plotHeight - EDGE_INSET * 2);
  const linePath = createLinePath(points, getX, getY, maxGapMs);
  const hasGap = maxGapMs > 0 && points.some((point, index) => (
    index > 0 && point.time - points[index - 1].time > maxGapMs
  ));
  const areaPath = points.length > 1 && !hasGap
    ? `${linePath} L ${getX(points[points.length - 1], points.length - 1)} ${PAD.top + plotHeight} L ${getX(points[0], 0)} ${PAD.top + plotHeight} Z`
    : '';
  const timeAxis = useMemo(
    () => createChartTimeAxis(points, getX, plotWidth),
    [points, plotWidth, timeRange],
  );
  const selectedPoint = points.find((point) => pointKey(point) === selectedKey);
  const selectedIndex = selectedPoint ? points.indexOf(selectedPoint) : -1;
  const selectedX = selectedIndex >= 0
    ? PAD.left + getX(selectedPoint, selectedIndex) - scrollOffset
    : 0;
  const selectedY = selectedIndex >= 0 ? getY(selectedPoint.value) : 0;
  const selectedIsVisible = selectedX >= PAD.left && selectedX <= width - PAD.right;
  const tooltipWidth = Math.min(184, Math.max(150, width - 16));
  const tooltipLeft = Math.max(8, Math.min(selectedX - tooltipWidth / 2, width - tooltipWidth - 8));
  const tooltipTop = selectedY < PAD.top + 88 ? selectedY + 12 : selectedY - 88;

  useEffect(() => {
    if (width <= PAD.left || points.length === 0 || !scrollRef.current) return;

    const frame = requestAnimationFrame(() => {
      if (!hasPositionedInitially.current) {
        scrollRef.current?.scrollToEnd({ animated: false });
        hasPositionedInitially.current = true;
        isAtLatest.current = true;
      } else if (isAtLatest.current && !isUserScrolling.current) {
        scrollRef.current?.scrollToEnd({ animated: false });
      }
    });

    return () => cancelAnimationFrame(frame);
  }, [width, contentWidth, points.length, latestPointKey]);

  const updateScrollPosition = (event) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    if (selectedKeyRef.current) setScrollOffset(contentOffset.x);
    isAtLatest.current = contentOffset.x + layoutMeasurement.width
      >= contentSize.width - LATEST_EDGE_THRESHOLD;
  };

  return (
    <View
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={{
        height: HEIGHT,
        overflow: 'hidden',
        borderRadius: 14,
        backgroundColor: dark ? colors.card : '#FFFFFF',
        borderColor: colors.border,
        borderWidth: 1,
      }}
    >
      {width > PAD.left + PAD.right && (
        <View style={{ width, height: HEIGHT, flexDirection: 'row' }}>
          <Svg width={PAD.left} height={HEIGHT}>
            <SvgText
              x={3}
              y={11}
              fontSize={8}
              fill={colors.mutedText}
              textAnchor="start"
            >
              {unit}
            </SvgText>
            {yTicks.map((value) => {
              const y = getY(value);
              return (
                <React.Fragment key={value}>
                  <Line
                    x1={PAD.left - 4}
                    x2={PAD.left}
                    y1={y}
                    y2={y}
                    stroke={colors.grid}
                    strokeOpacity={dark ? 0.3 : 0.18}
                    strokeWidth={1}
                  />
                  <SvgText
                    x={PAD.left - 7}
                    y={y}
                    fontSize={9}
                    fill={colors.mutedText}
                    textAnchor="end"
                    alignmentBaseline="middle"
                  >
                    {value.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                  </SvgText>
                </React.Fragment>
              );
            })}
          </Svg>

          <ScrollView
            ref={scrollRef}
            horizontal
            nestedScrollEnabled
            scrollEnabled={contentWidth > viewportWidth}
            showsHorizontalScrollIndicator={false}
            scrollEventThrottle={16}
            onScroll={updateScrollPosition}
            onScrollBeginDrag={() => { isUserScrolling.current = true; }}
            onScrollEndDrag={(event) => {
              updateScrollPosition(event);
              isUserScrolling.current = false;
            }}
            onMomentumScrollBegin={() => { isUserScrolling.current = true; }}
            onMomentumScrollEnd={(event) => {
              updateScrollPosition(event);
              isUserScrolling.current = false;
            }}
            style={{ width: viewportWidth, flexGrow: 0 }}
          >
            <Svg width={contentWidth} height={HEIGHT}>
              <Defs>
                <LinearGradient id="turbidityAreaFill" x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0%" stopColor={lineColor} stopOpacity={dark ? 0.16 : 0.18} />
                  <Stop offset="100%" stopColor={lineColor} stopOpacity="0.015" />
                </LinearGradient>
              </Defs>
              {yTicks.map((value) => {
                const y = getY(value);
                return (
                  <Line
                    key={value}
                    x1={0}
                    x2={plotWidth}
                    y1={y}
                    y2={y}
                    stroke={colors.grid}
                    strokeOpacity={dark ? 0.3 : 0.18}
                    strokeWidth={1}
                  />
                );
              })}

              {areaPath ? (
                <Path
                  d={areaPath}
                  fill="url(#turbidityAreaFill)"
                />
              ) : null}
              {linePath ? (
                <Path
                  d={linePath}
                  fill="none"
                  stroke={lineColor}
                  strokeWidth={2.5}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              ) : null}

              {points.map((point, index) => {
                const x = getX(point, index);
                const y = getY(point.value);
                return (
                  <React.Fragment key={`${pointKey(point)}-${index}`}>
                    <Circle
                      cx={x}
                      cy={y}
                      r={11}
                      fill="transparent"
                      onPress={() => {
                        const key = pointKey(point);
                        selectedKeyRef.current = key;
                        setSelectedKey(key);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`${point.value} ${unit} at ${new Date(point.time).toLocaleString([], {
                        timeZone: TIME_ZONE,
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}`}
                    />
                    {timeAxis.indexes.has(index) && (
                      <SvgText
                        x={x}
                        y={HEIGHT - 9}
                        fontSize={9}
                        fill={colors.mutedText}
                        textAnchor={index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle'}
                        alignmentBaseline="alphabetic"
                      >
                        {timeAxis.labels[index]}
                      </SvgText>
                    )}
                  </React.Fragment>
                );
              })}
            </Svg>
          </ScrollView>
        </View>
      )}
      {selectedPoint && selectedIsVisible && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: tooltipLeft,
            top: tooltipTop,
            width: tooltipWidth,
            paddingHorizontal: 10,
            paddingVertical: 7,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.card,
          }}
        >
          <Text style={{ color: colors.textStrong, fontSize: 12, fontWeight: '700' }}>
            Reading: {selectedPoint.value.toFixed(1)} {unit}
          </Text>
          <Text style={{ color: colors.mutedText, fontSize: 9, marginTop: 2 }}>
            {new Date(selectedPoint.time).toLocaleString([], {
              timeZone: TIME_ZONE,
              year: 'numeric',
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            })}
          </Text>
        </View>
      )}
    </View>
  );
}
