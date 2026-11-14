import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';
import Animated, { FadeOut, SlideInDown, SlideInUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { withUniwind } from 'uniwind';
import { cx } from '../../../utils/cx';
import { Text } from '../text';

export type ToastPlacement =
  | 'top'
  | 'top left'
  | 'top right'
  | 'bottom'
  | 'bottom left'
  | 'bottom right';

export type ToastVariant = 'solid' | 'outline';
export type ToastAction = 'error' | 'warning' | 'success' | 'info' | 'muted';

export type ToastShowOptions = {
  id?: string;
  placement?: ToastPlacement;
  duration?: number | null;
  render: (props: { id: string }) => React.ReactNode;
};

type ToastItem = {
  id: string;
  placement: ToastPlacement;
  render: (props: { id: string }) => React.ReactNode;
};

type ToastController = {
  show: (options: ToastShowOptions) => string;
  close: (id: string) => void;
  closeAll: () => void;
  isActive: (id: string) => boolean;
};

const ToastHostContext = createContext<ToastController | null>(null);

type ToastStyleContextValue = {
  variant: ToastVariant;
  action: ToastAction;
};

const ToastStyleContext = createContext<ToastStyleContextValue>({
  variant: 'solid',
  action: 'muted',
});

const StyledAnimatedView = withUniwind(Animated.View);

export function ToastHostProvider({ children }: { children?: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const nextIdRef = useRef(1);
  const insets = useSafeAreaInsets();

  const clearTimer = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
  }, []);

  const close = useCallback(
    (id: string) => {
      clearTimer(id);
      setItems((prev) => prev.filter((item) => item.id !== id));
    },
    [clearTimer]
  );

  const closeAll = useCallback(() => {
    for (const timer of timersRef.current.values()) {
      clearTimeout(timer);
    }
    timersRef.current.clear();
    setItems([]);
  }, []);

  const isActive = useCallback(
    (id: string) => items.some((item) => item.id === id),
    [items]
  );

  const show = useCallback(
    ({ id, placement = 'top', duration = 4000, render }: ToastShowOptions): string => {
      const toastId = id ?? `boardui-toast-${nextIdRef.current++}`;
      clearTimer(toastId);
      setItems((prev) => [...prev.filter((item) => item.id !== toastId), { id: toastId, placement, render }]);
      if (duration !== null && duration > 0) {
        const timer = setTimeout(() => {
          close(toastId);
        }, duration);
        timersRef.current.set(toastId, timer);
      }
      return toastId;
    },
    [clearTimer, close]
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const controller = useMemo<ToastController>(
    () => ({ show, close, closeAll, isActive }),
    [show, close, closeAll, isActive]
  );

  const topItems = items.filter((item) => item.placement.startsWith('top'));
  const bottomItems = items.filter((item) => item.placement.startsWith('bottom'));

  return (
    <ToastHostContext.Provider value={controller}>
      {children}
      {topItems.length > 0 ? (
        <View
          pointerEvents="box-none"
          style={{ top: insets.top + 8 }}
          className="absolute inset-x-0 z-50 items-center gap-2 px-4"
        >
          {topItems.map((item) => (
            <View key={item.id} pointerEvents="box-none" className="w-full max-w-md items-center">
              {item.render({ id: item.id })}
            </View>
          ))}
        </View>
      ) : null}
      {bottomItems.length > 0 ? (
        <View
          pointerEvents="box-none"
          style={{ bottom: insets.bottom + 8 }}
          className="absolute inset-x-0 z-50 items-center gap-2 px-4"
        >
          {bottomItems.map((item) => (
            <View key={item.id} pointerEvents="box-none" className="w-full max-w-md items-center">
              {item.render({ id: item.id })}
            </View>
          ))}
        </View>
      ) : null}
    </ToastHostContext.Provider>
  );
}

const FALLBACK_TOAST: ToastController = {
  show: () => '',
  close: () => undefined,
  closeAll: () => undefined,
  isActive: () => false,
};

export function useToast(): ToastController {
  return useContext(ToastHostContext) ?? FALLBACK_TOAST;
}

const ACTION_SURFACE: Record<ToastAction, string> = {
  error: 'border-border-error-default/40 bg-background-primary-default',
  warning: 'border-amber-400/50 bg-background-primary-default',
  success: 'border-lime-500/40 bg-background-primary-default',
  info: 'border-accent-300/60 bg-background-primary-default',
  muted: 'border-separator-border bg-background-primary-default',
};

const TITLE_TONE: Record<ToastAction, string> = {
  error: 'text-text-error-primary',
  warning: 'text-amber-700 dark:text-amber-400',
  success: 'text-lime-700 dark:text-lime-400',
  info: 'text-text-accent',
  muted: 'text-text-primary',
};

const TEXT_SIZE_CLASS: Record<
  '2xs' | 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl' | '4xl' | '5xl' | '6xl',
  string
> = {
  '2xs': 'text-2xs',
  xs: 'text-caption-1-regular',
  sm: 'text-body-2-regular',
  md: 'text-body-regular',
  lg: 'text-headline-regular',
  xl: 'text-title-3-regular',
  '2xl': 'text-title-2-regular',
  '3xl': 'text-title-1-regular',
  '4xl': 'text-display-4-regular',
  '5xl': 'text-display-3-regular',
  '6xl': 'text-display-2-regular',
};

type IToastProps = React.ComponentProps<typeof StyledAnimatedView> & {
  className?: string;
  variant?: ToastVariant;
  action?: ToastAction;
  placement?: ToastPlacement;
};

const Toast = React.forwardRef<React.ComponentRef<typeof Animated.View>, IToastProps>(
  function Toast(
    { className, variant = 'outline', action = 'muted', placement = 'top', ...props },
    ref
  ) {
    const contextValue = useMemo(() => ({ variant, action }), [variant, action]);
    return (
      <ToastStyleContext.Provider value={contextValue}>
        <StyledAnimatedView
          ref={ref}
          entering={placement.startsWith('bottom') ? SlideInDown.duration(180) : SlideInUp.duration(180)}
          exiting={FadeOut.duration(150)}
          className={cx(
            'm-1 w-full rounded-notification-card border p-3.5 shadow-dropdown',
            variant === 'solid' && action === 'muted'
              ? 'border-separator-border bg-background-secondary-default'
              : ACTION_SURFACE[action],
            className
          )}
          {...props}
        />
      </ToastStyleContext.Provider>
    );
  }
);

type TextSize = keyof typeof TEXT_SIZE_CLASS;

type IToastTitleProps = React.ComponentProps<typeof Text> & {
  className?: string;
  size?: TextSize;
  isTruncated?: boolean;
  bold?: boolean;
  underline?: boolean;
  strikeThrough?: boolean;
  sub?: boolean;
  italic?: boolean;
  highlight?: boolean;
};

const ToastTitle = React.forwardRef<React.ComponentRef<typeof Text>, IToastTitleProps>(
  function ToastTitle(
    { className, size = 'sm', bold = true, underline, strikeThrough, isTruncated, sub, italic, highlight, children, ...props },
    ref
  ) {
    const { action } = useContext(ToastStyleContext);

    useEffect(() => {
      if (typeof children === 'string' && children.length > 0 && Platform.OS !== 'web') {
        AccessibilityInfo.announceForAccessibility(children);
      }
    }, [children]);

    return (
      <Text
        {...props}
        ref={ref}
        size={size}
        bold={bold}
        underline={underline}
        strikeThrough={strikeThrough}
        isTruncated={isTruncated}
        sub={sub}
        italic={italic}
        highlight={highlight}
        aria-live="assertive"
        aria-atomic="true"
        role="alert"
        className={cx(
          'text-left tracking-normal',
          size === 'sm' ? 'text-body-semibold' : TEXT_SIZE_CLASS[size],
          TITLE_TONE[action],
          className
        )}
      >
        {children}
      </Text>
    );
  }
);

type IToastDescriptionProps = React.ComponentProps<typeof Text> & {
  className?: string;
  size?: TextSize;
  isTruncated?: boolean;
  bold?: boolean;
  underline?: boolean;
  strikeThrough?: boolean;
  sub?: boolean;
  italic?: boolean;
  highlight?: boolean;
};

const ToastDescription = React.forwardRef<React.ComponentRef<typeof Text>, IToastDescriptionProps>(
  function ToastDescription(
    { className, size = 'sm', bold, underline, strikeThrough, isTruncated, sub, italic, highlight, ...props },
    ref
  ) {
    return (
      <Text
        ref={ref}
        size={size}
        bold={bold}
        underline={underline}
        strikeThrough={strikeThrough}
        isTruncated={isTruncated}
        sub={sub}
        italic={italic}
        highlight={highlight}
        {...props}
        className={cx(
          'text-left text-text-secondary',
          size === 'sm' ? 'text-body-2-regular' : TEXT_SIZE_CLASS[size],
          className
        )}
      />
    );
  }
);

Toast.displayName = 'Toast';
ToastTitle.displayName = 'ToastTitle';
ToastDescription.displayName = 'ToastDescription';

export { Toast, ToastDescription, ToastTitle };
