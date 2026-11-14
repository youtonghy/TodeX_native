import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import {
  I18nManager,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { cx } from '../../../utils/cx';

type SliderOrientation = 'horizontal' | 'vertical';

type SliderContextValue = {
  value: number;
  minValue: number;
  maxValue: number;
  step: number;
  percentage: number;
  isDisabled: boolean;
  orientation: SliderOrientation;
  isReversed: boolean;
  updateFromPosition: (locationX: number, locationY: number, commit: boolean) => void;
  setTrackMeasure: (width: number, height: number) => void;
};

const SliderContext = createContext<SliderContextValue>({
  value: 0,
  minValue: 0,
  maxValue: 100,
  step: 1,
  percentage: 0,
  isDisabled: false,
  orientation: 'horizontal',
  isReversed: false,
  updateFromPosition: () => undefined,
  setTrackMeasure: () => undefined,
});

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function snapToStep(raw: number, min: number, max: number, step: number): number {
  const stepped = step > 0 ? Math.round((raw - min) / step) * step + min : raw;
  const clamped = clamp(stepped, min, max);
  // Eliminate float noise (e.g. 0.30000000000000004).
  const precision = step.toString().split('.')[1]?.length ?? 0;
  return precision > 0 ? Number(clamped.toFixed(precision)) : Math.round(clamped * 1000) / 1000;
}

export type SliderProps = React.ComponentPropsWithoutRef<typeof View> & {
  className?: string;
  value?: number;
  defaultValue?: number;
  minValue?: number;
  maxValue?: number;
  step?: number;
  orientation?: SliderOrientation;
  isReversed?: boolean;
  isDisabled?: boolean;
  isReadOnly?: boolean;
  onChange?: (value: number) => void;
  onChangeEnd?: (value: number) => void;
};

const Slider = React.forwardRef<React.ComponentRef<typeof View>, SliderProps>(
  function Slider(
    {
      className,
      value,
      defaultValue = 0,
      minValue = 0,
      maxValue = 100,
      step = 1,
      orientation = 'horizontal',
      isReversed = false,
      isDisabled = false,
      isReadOnly = false,
      onChange,
      onChangeEnd,
      accessibilityLabel,
      onAccessibilityAction,
      children,
      ...props
    },
    ref
  ) {
    const [internalValue, setInternalValue] = useState(defaultValue);
    const trackSizeRef = useRef({ width: 0, height: 0 });
    const activeValue = clamp(value ?? internalValue, minValue, maxValue);
    const span = maxValue - minValue;
    const percentage = span > 0 ? clamp(((activeValue - minValue) / span) * 100, 0, 100) : 0;

    const commitValue = useCallback(
      (next: number, isEnd: boolean) => {
        if (value === undefined) setInternalValue(next);
        onChange?.(next);
        if (isEnd) onChangeEnd?.(next);
      },
      [onChange, onChangeEnd, value]
    );

    const updateFromPosition = useCallback(
      (locationX: number, locationY: number, isEnd: boolean) => {
        if (isDisabled || isReadOnly || span <= 0) return;
        const { width, height } = trackSizeRef.current;
        const size = orientation === 'vertical' ? height : width;
        if (size <= 0) return;

        let ratio =
          orientation === 'vertical'
            ? 1 - locationY / size
            : locationX / size;
        if (isReversed || (orientation === 'horizontal' && I18nManager.isRTL)) {
          ratio = 1 - ratio;
        }
        ratio = clamp(ratio, 0, 1);
        const next = snapToStep(minValue + ratio * span, minValue, maxValue, step);
        commitValue(next, isEnd);
      },
      [commitValue, isDisabled, isReadOnly, isReversed, maxValue, minValue, orientation, span, step]
    );

    const setTrackMeasure = useCallback((width: number, height: number) => {
      trackSizeRef.current = { width, height };
    }, []);

    const ctxValue = useMemo<SliderContextValue>(
      () => ({
        value: activeValue,
        minValue,
        maxValue,
        step,
        percentage,
        isDisabled,
        orientation,
        isReversed,
        updateFromPosition,
        setTrackMeasure,
      }),
      [
        activeValue,
        minValue,
        maxValue,
        step,
        percentage,
        isDisabled,
        orientation,
        isReversed,
        updateFromPosition,
        setTrackMeasure,
      ]
    );

    return (
      <SliderContext.Provider value={ctxValue}>
        <View
          ref={ref}
          accessibilityRole="adjustable"
          accessibilityLabel={accessibilityLabel}
          accessibilityValue={{ min: minValue, max: maxValue, now: activeValue }}
          accessibilityState={{ disabled: isDisabled }}
          accessibilityActions={[
            { name: 'increment' },
            { name: 'decrement' },
          ]}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === 'increment') {
              commitValue(clamp(activeValue + step, minValue, maxValue), true);
            } else if (event.nativeEvent.actionName === 'decrement') {
              commitValue(clamp(activeValue - step, minValue, maxValue), true);
            }
            onAccessibilityAction?.(event);
          }}
          className={cx(
            'items-center justify-center',
            orientation === 'vertical' ? 'h-full py-2' : 'min-h-8 w-full px-2',
            isDisabled && 'opacity-40',
            className
          )}
          {...props}
        >
          {children}
        </View>
      </SliderContext.Provider>
    );
  }
);

export type SliderTrackProps = React.ComponentPropsWithoutRef<typeof View> & {
  className?: string;
};

const SliderTrack = React.forwardRef<React.ComponentRef<typeof View>, SliderTrackProps>(
  function SliderTrack({ className, onLayout, children, ...props }, ref) {
    const {
      orientation,
      isReversed,
      isDisabled,
      updateFromPosition,
      setTrackMeasure,
    } = useContext(SliderContext);

    const handleLayout = (event: LayoutChangeEvent) => {
      setTrackMeasure(event.nativeEvent.layout.width, event.nativeEvent.layout.height);
      onLayout?.(event);
    };

    const handleResponder = (event: GestureResponderEvent, isEnd: boolean) => {
      updateFromPosition(event.nativeEvent.locationX, event.nativeEvent.locationY, isEnd);
    };

    return (
      <View
        ref={ref}
        hitSlop={16}
        onLayout={handleLayout}
        onStartShouldSetResponder={() => !isDisabled}
        onMoveShouldSetResponder={() => !isDisabled}
        onResponderGrant={(event) => handleResponder(event, false)}
        onResponderMove={(event) => handleResponder(event, false)}
        onResponderRelease={(event) => handleResponder(event, true)}
        className={cx(
          'relative justify-center overflow-visible rounded-full bg-background-tertiary-default',
          orientation === 'vertical' ? 'h-full w-1.5 flex-col-reverse' : 'h-1.5 w-full flex-row',
          orientation === 'horizontal' && isReversed && 'flex-row-reverse',
          orientation === 'vertical' && isReversed && 'flex-col',
          className
        )}
        {...props}
      >
        {children}
      </View>
    );
  }
);

export type SliderFilledTrackProps = React.ComponentPropsWithoutRef<typeof View> & {
  className?: string;
};

const SliderFilledTrack = React.forwardRef<React.ComponentRef<typeof View>, SliderFilledTrackProps>(
  function SliderFilledTrack({ className, style, ...props }, ref) {
    const { orientation, percentage } = useContext(SliderContext);
    return (
      <View
        ref={ref}
        pointerEvents="none"
        style={[
          orientation === 'vertical'
            ? { height: `${percentage}%` }
            : { width: `${percentage}%`, marginRight: 'auto' },
          style,
        ]}
        className={cx(
          'rounded-full bg-accent-600',
          orientation === 'vertical' ? 'w-full' : 'h-full',
          className
        )}
        {...props}
      />
    );
  }
);

export type SliderThumbProps = React.ComponentPropsWithoutRef<typeof View> & {
  className?: string;
};

const SliderThumb = React.forwardRef<React.ComponentRef<typeof View>, SliderThumbProps>(
  function SliderThumb({ className, style, ...props }, ref) {
    const { orientation, isReversed, percentage } = useContext(SliderContext);
    const offsetStyle =
      orientation === 'vertical'
        ? isReversed
          ? { top: `${percentage}%`, marginTop: -8 }
          : { bottom: `${percentage}%`, marginBottom: -8 }
        : isReversed
          ? { right: `${percentage}%`, marginRight: -8 }
          : { left: `${percentage}%`, marginLeft: -8 };

    return (
      <View
        ref={ref}
        pointerEvents="none"
        style={[offsetStyle, style]}
        className={cx(
          'absolute size-4 rounded-full border-2 border-accent-600 bg-white shadow-sm',
          className
        )}
        {...props}
      />
    );
  }
);

Slider.displayName = 'Slider';
SliderTrack.displayName = 'SliderTrack';
SliderFilledTrack.displayName = 'SliderFilledTrack';
SliderThumb.displayName = 'SliderThumb';

export { Slider, SliderFilledTrack, SliderThumb, SliderTrack };
