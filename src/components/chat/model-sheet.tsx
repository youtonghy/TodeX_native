import type { ProviderModelDescriptor } from '@todex/protocol/v2';
import { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { BottomSheet, Chip, Description, ListGroup, SearchField, Separator, Typography } from 'heroui-native';
import { Fragment, useState } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
import type { ModelChoice } from '../../session/models';
import { Icon } from '../icon';

/** Model and reasoning effort for the next prompt. */
export function ModelSheet({ isOpen, onOpenChange, models, choice, onChange }: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  models: ProviderModelDescriptor[];
  choice: ModelChoice;
  onChange: (choice: ModelChoice) => void;
}) {
  const t = useT();
  const [query, setQuery] = useState('');
  const selected = models.find((model) => model.id === choice.model);
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? models.filter((model) => [model.id, model.displayName, model.description].some((text) => text?.toLowerCase().includes(needle)))
    : models;
  return (
    <BottomSheet isOpen={isOpen} onOpenChange={onOpenChange}>
      <BottomSheet.Portal>
        <BottomSheet.Overlay />
        <BottomSheet.Content snapPoints={['60%']} enableOverDrag={false} enableDynamicSizing={false} contentContainerClassName="h-full">
          <BottomSheet.Title className="mb-3">{t('chat.modelPopover')}</BottomSheet.Title>
          <BottomSheetScrollView contentContainerClassName="gap-4 pb-10">
            {selected?.supportedReasoningEfforts.length ? (
              <View className="gap-2">
                <Typography.Paragraph type="body-sm" color="muted">{t('ap.reasoningEffort')}</Typography.Paragraph>
                <View className="flex-row flex-wrap gap-2">
                  {['', ...selected.supportedReasoningEfforts].map((effort) => (
                    <Chip
                      key={effort || 'default'}
                      variant={choice.reasoningEffort === effort ? 'primary' : 'secondary'}
                      onPress={() => onChange({ ...choice, reasoningEffort: effort })}
                    >
                      {effort || t('chat.effortDefault')}
                    </Chip>
                  ))}
                </View>
              </View>
            ) : null}
            {models.length > 6 ? (
              <SearchField value={query} onChange={setQuery}>
                <SearchField.Group>
                  <SearchField.SearchIcon />
                  <SearchField.Input placeholder={t('chat.searchModels')} />
                  <SearchField.ClearButton />
                </SearchField.Group>
              </SearchField>
            ) : null}
            {!shown.length ? <Description>{t('chat.noMatchingModels')}</Description> : null}
            <ListGroup>
              {shown.map((model, index) => (
                <Fragment key={model.id}>
                  {index > 0 ? <Separator className="mx-4" /> : null}
                  <ListGroup.Item
                    onPress={() => onChange({
                      model: model.id,
                      reasoningEffort: model.supportedReasoningEfforts.includes(choice.reasoningEffort) ? choice.reasoningEffort : model.defaultReasoningEffort ?? '',
                    })}
                  >
                    <ListGroup.ItemContent>
                      <ListGroup.ItemTitle>{model.displayName || model.id}</ListGroup.ItemTitle>
                      {model.description ? <ListGroup.ItemDescription numberOfLines={2}>{model.description}</ListGroup.ItemDescription> : null}
                    </ListGroup.ItemContent>
                    {model.id === choice.model ? <Icon name="checkmark" size={18} className="text-accent" /> : null}
                  </ListGroup.Item>
                </Fragment>
              ))}
            </ListGroup>
          </BottomSheetScrollView>
        </BottomSheet.Content>
      </BottomSheet.Portal>
    </BottomSheet>
  );
}
