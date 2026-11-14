import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
} from 'react-native';
import Animated, { FadeOut, ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { withUniwind } from 'uniwind';
import { cx } from '../../../utils/cx';

export type MenuPlacement =
  | 'top'
  | 'bottom'
  | 'left'
  | 'right'
  | 'top left'
  | 'top right'
  | 'bottom left'
  | 'bottom right';

export type MenuSelectionMode = 'none' | 'single' | 'multiple';
export type MenuSelectedKeys = Iterable<string> | 'all';

type TriggerRenderProps = {
  onPress: () => void;
  'aria-expanded': boolean;
  accessibilityState: { expanded: boolean };
};

type MenuContextValue = {
  selectionMode: MenuSelectionMode;
  selectedSet: Set<string> | 'all';
  closeOnSelect: boolean;
  close: () => void;
  selectKey: (key: string) => void;
};

const MenuContext = createContext<MenuContextValue>({
  selectionMode: 'none',
  selectedSet: new Set(),
  closeOnSelect: true,
  close: () => undefined,
  selectKey: () => undefined,
});

const MenuItemKeyContext = createContext<string | undefined>(undefined);

const StyledAnimatedView = withUniwind(Animated.View);

type AnchorRect = { x: number; y: number; width: number; height: number };

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

function wrapMenuChildren(nodes: React.ReactNode): React.ReactNode {
  let autoIndex = 0;
  const walk = (node: React.ReactNode): React.ReactNode => {
    if (Array.isArray(node)) {
      return node.map((item) => walk(item));
    }
    if (!React.isValidElement(node)) return node;
    if (node.type === React.Fragment) {
      const fragmentChildren = (node.props as { children?: React.ReactNode }).children;
      return <React.Fragment key={node.key}>{walk(fragmentChildren)}</React.Fragment>;
    }
    const rawKey = node.key !== null ? String(node.key) : undefined;
    const providerKey = rawKey ?? `menu-child-${autoIndex++}`;
    return (
      <MenuItemKeyContext.Provider key={providerKey} value={rawKey}>
        {node}
      </MenuItemKeyContext.Provider>
    );
  };
  return walk(nodes);
}

export type MenuProps = {
  className?: string;
  isOpen?: boolean;
  defaultIsOpen?: boolean;
  onOpen?: () => void;
  onClose?: () => void;
  placement?: MenuPlacement;
  offset?: number;
  closeOnSelect?: boolean;
  selectionMode?: MenuSelectionMode;
  selectedKeys?: MenuSelectedKeys;
  onSelectionChange?: (keys: Set<string> | 'all') => void;
  trigger: (props: TriggerRenderProps, state: { open: boolean }) => React.ReactNode;
  children?: React.ReactNode;
};

const Menu = React.forwardRef<React.ComponentRef<typeof ScrollView>, MenuProps>(
  function Menu(
    {
      className,
      isOpen,
      defaultIsOpen = false,
      onOpen,
      onClose,
      placement = 'bottom left',
      offset = 6,
      closeOnSelect = true,
      selectionMode = 'none',
      selectedKeys,
      onSelectionChange,
      trigger,
      children,
    },
    ref
  ) {
    const [internalOpen, setInternalOpen] = useState(defaultIsOpen);
    const open = isOpen ?? internalOpen;
    const anchorRef = useRef<React.ComponentRef<typeof View>>(null);
    const [anchor, setAnchor] = useState<AnchorRect | null>(null);
    const [menuSize, setMenuSize] = useState<{ width: number; height: number } | null>(null);
    const windowSize = useWindowDimensions();
    const insets = useSafeAreaInsets();

    const closeMenu = useCallback(() => {
      if (isOpen === undefined) setInternalOpen(false);
      onClose?.();
    }, [isOpen, onClose]);

    const openMenu = useCallback(() => {
      const present = (rect: AnchorRect | null) => {
        setAnchor(rect);
        if (isOpen === undefined) setInternalOpen(true);
        onOpen?.();
      };
      if (anchorRef.current && typeof anchorRef.current.measureInWindow === 'function') {
        anchorRef.current.measureInWindow((x: number, y: number, width: number, height: number) => {
          if (width > 0 || height > 0) {
            present({ x, y, width, height });
          } else {
            present(null);
          }
        });
      } else {
        present(null);
      }
    }, [isOpen, onOpen]);

    const toggleMenu = useCallback(() => {
      if (open) closeMenu();
      else openMenu();
    }, [closeMenu, open, openMenu]);

    const selectedSet = useMemo<Set<string> | 'all'>(() => {
      if (selectedKeys === 'all') return 'all';
      return selectedKeys ? new Set(selectedKeys) : new Set();
    }, [selectedKeys]);

    const selectKey = useCallback(
      (itemKey: string) => {
        if (selectionMode === 'single') {
          onSelectionChange?.(new Set([itemKey]));
        } else if (selectionMode === 'multiple') {
          const base = selectedSet === 'all' ? new Set<string>() : new Set(selectedSet);
          if (base.has(itemKey)) base.delete(itemKey);
          else base.add(itemKey);
          onSelectionChange?.(base);
        }
      },
      [onSelectionChange, selectedSet, selectionMode]
    );

    const ctxValue = useMemo<MenuContextValue>(
      () => ({
        selectionMode,
        selectedSet,
        closeOnSelect,
        close: closeMenu,
        selectKey,
      }),
      [selectionMode, selectedSet, closeOnSelect, closeMenu, selectKey]
    );

    const positionStyle = useMemo(() => {
      const margin = 12;
      const w = menuSize?.width ?? 220;
      const h = menuSize?.height ?? 180;
      const rect = anchor ?? {
        x: margin,
        y: insets.top + 56,
        width: 40,
        height: 40,
      };
      const isRight = placement.endsWith('right');
      const isTop = placement.startsWith('top');

      const rawLeft = isRight ? rect.x + rect.width - w : rect.x;
      const left = clamp(rawLeft, margin, windowSize.width - w - margin);

      const minTop = insets.top + 8;
      const maxTop = windowSize.height - h - insets.bottom - 8;
      const aboveTop = rect.y - h - offset;
      const belowTop = rect.y + rect.height + offset;
      const preferredTop = isTop
        ? aboveTop >= minTop
          ? aboveTop
          : belowTop
        : belowTop <= maxTop
          ? belowTop
          : Math.max(minTop, aboveTop);
      const top = clamp(preferredTop, minTop, maxTop);

      return { position: 'absolute' as const, top, left };
    }, [anchor, insets.bottom, insets.top, menuSize, offset, placement, windowSize.height, windowSize.width]);

    const renderedChildren = useMemo(() => wrapMenuChildren(children), [children]);

    return (
      <MenuContext.Provider value={ctxValue}>
        <View ref={anchorRef} collapsable={false}>
          {trigger(
            {
              onPress: toggleMenu,
              'aria-expanded': open,
              accessibilityState: { expanded: open },
            },
            { open }
          )}
        </View>
        {open ? (
          <Modal
            transparent
            visible={open}
            animationType="none"
            statusBarTranslucent
            onRequestClose={closeMenu}
          >
            <View className="flex-1">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close menu"
                onPress={closeMenu}
                className="absolute inset-0 web:cursor-default"
              />
              <StyledAnimatedView
                entering={ZoomIn.duration(130).withInitialValues({ transform: [{ scale: 0.94 }] })}
                exiting={FadeOut.duration(110)}
                style={[positionStyle, { opacity: menuSize ? 1 : 0.98 }]}
                onLayout={(event) => {
                  const { width, height } = event.nativeEvent.layout;
                  setMenuSize((prev) =>
                    prev && prev.width === width && prev.height === height ? prev : { width, height }
                  );
                }}
              >
                <ScrollView
                  ref={ref}
                  bounces={false}
                  keyboardShouldPersistTaps="handled"
                  className={cx(
                    'max-h-[300px] min-w-[180px] rounded-xl border border-separator-border bg-background-primary-default p-1 shadow-dropdown',
                    className
                  )}
                >
                  {renderedChildren}
                </ScrollView>
              </StyledAnimatedView>
            </View>
          </Modal>
        ) : null}
      </MenuContext.Provider>
    );
  }
);

type TextModifierProps = {
  isTruncated?: boolean;
  bold?: boolean;
  underline?: boolean;
  strikeThrough?: boolean;
  sub?: boolean;
  italic?: boolean;
  highlight?: boolean;
};

export type MenuItemProps = React.ComponentPropsWithoutRef<typeof Pressable> & {
  className?: string;
  textValue?: string;
  closeOnSelect?: boolean;
  isDisabled?: boolean;
};

const MenuItem = React.forwardRef<React.ComponentRef<typeof Pressable>, MenuItemProps>(
  function MenuItem(
    {
      className,
      textValue,
      closeOnSelect,
      disabled,
      isDisabled,
      onPress,
      accessibilityLabel,
      ...props
    },
    ref
  ) {
    const menu = useContext(MenuContext);
    const itemKey = useContext(MenuItemKeyContext);
    const off = Boolean(disabled ?? isDisabled);
    const hasCustomOpacity = Boolean(className?.includes('opacity-'));

    const handlePress = (event: GestureResponderEvent) => {
      if (off) return;
      onPress?.(event);
      if (itemKey !== undefined && menu.selectionMode !== 'none') {
        menu.selectKey(itemKey);
      }
      if (closeOnSelect ?? menu.closeOnSelect) {
        menu.close();
      }
    };

    return (
      <Pressable
        ref={ref}
        disabled={off}
        accessibilityRole="menuitem"
        accessibilityLabel={accessibilityLabel ?? textValue}
        accessibilityState={{ disabled: off }}
        onPress={handlePress}
        className={cx(
          'min-w-[200px] flex-row items-center rounded-lg px-3 py-2.5 active:bg-dropdown-item-hover-background web:hover:bg-dropdown-item-hover-background',
          off && !hasCustomOpacity && 'opacity-40',
          className
        )}
        {...props}
      />
    );
  }
);

export type MenuItemLabelProps = React.ComponentPropsWithoutRef<typeof Text> &
  TextModifierProps & {
    className?: string;
  };

const MenuItemLabel = React.forwardRef<React.ComponentRef<typeof Text>, MenuItemLabelProps>(
  function MenuItemLabel(
    { className, isTruncated, bold, underline, strikeThrough, sub, italic, highlight, ...props },
    ref
  ) {
    return (
      <Text
        ref={ref}
        maxFontSizeMultiplier={2}
        className={cx(
          'text-body-regular text-text-primary',
          isTruncated && 'web:truncate',
          bold && 'font-bold',
          underline && 'underline',
          strikeThrough && 'line-through',
          sub && 'text-caption-1-regular',
          italic && 'italic',
          highlight && 'bg-yellow-500',
          className
        )}
        {...props}
      />
    );
  }
);

const MenuSeparator = React.forwardRef<
  React.ComponentRef<typeof View>,
  React.ComponentPropsWithoutRef<typeof View> & { className?: string }
>(function MenuSeparator({ className, ...props }, ref) {
  return (
    <View
      ref={ref}
      className={cx('my-1 h-px w-full bg-separator-border', className)}
      {...props}
    />
  );
});

Menu.displayName = 'Menu';
MenuItem.displayName = 'MenuItem';
MenuItemLabel.displayName = 'MenuItemLabel';
MenuSeparator.displayName = 'MenuSeparator';

export { Menu, MenuItem, MenuItemLabel, MenuSeparator };
