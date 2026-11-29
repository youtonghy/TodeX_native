import { Button, type ButtonProps } from '@todex/beui/beui/components/button';
import { MenuAnchor, useMenu } from '@todex/beui/beui/components/menu';

/**
 * A beUI Button that opens the enclosing beUI `Menu`, which unfolds from it.
 * Use it inside `<Menu>` in place of `MenuTrigger` when the trigger should
 * look like a button.
 */
export function MenuButton(props: ButtonProps) {
  const { open, setOpen } = useMenu();
  return (
    <MenuAnchor>
      <Button {...props} accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} />
    </MenuAnchor>
  );
}
