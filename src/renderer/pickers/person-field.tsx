import { UserRound, UserRoundPlus, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import type { Place } from "../../core/model.ts";
import { personKey } from "../../core/text.ts";
import { NAME_MAX } from "../../shared/limits.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { Button, FieldNote, Icon, IconButton, TextField } from "../design/index.ts";
import { type Anchor, Popover } from "../markdown/popover.tsx";
import { details, matchedRange, type Person, pickerList, samePerson, typedPerson } from "../people.ts";
import { usePlaces } from "../places.ts";

interface Props {
  label: string;
  /** Where the record sits: the people seen from there are listed. */
  place: Place;
  value: Person | null;
  onChange(value: Person | null): void;
  /** Why the person cannot stay, under the field. */
  error?: string | null;
  /** Contacts not to list: they are chosen already. */
  without?: readonly (number | null)[];
  /** The list is always there, as in its own popover. */
  open?: boolean;
  /** Enter with nothing left to choose. */
  onEnter?(): void;
}

/** Someone chosen by name, or a new contact, created only when what they are chosen for is saved. */
export function PersonField({ label, place, value, onChange, error, without = [], open: always, onEnter }: Props) {
  const { t } = useApp();
  const id = useId();
  const places = usePlaces();
  const { data } = useQuery("people.visible", place);
  const visible = data ?? [];
  const [typed, setTyped] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const listed = visible.filter(({ contact }) => !without.includes(contact.id));
  const { groups, create: unknown } = pickerList(listed, typed ?? "");
  // Not read yet, the contacts cannot tell whether it is one of them.
  const unsure = Boolean(typed?.trim()) && !data;
  const create = unsure ? null : unknown;
  const people = groups.flatMap((group) => group.people);
  const count = people.length + (create ? 1 : 0);
  const current = Math.min(at, count - 1);
  const shown = (open || always) && count > 0;

  // biome-ignore lint/correctness/useExhaustiveDependencies: when the row changes
  useEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const take = (index: number) => {
    const person = people[index]?.contact;
    if (person) onChange({ id: person.id, name: person.name });
    else if (create) onChange({ id: null, name: create });
    setTyped(null);
    setOpen(false);
  };
  /** The name typed is taken as it is. A list on its own that closes chose nothing. */
  const settle = () => {
    setOpen(false);
    if (unsure) return;
    const same = value !== null && personKey(typed ?? "") === personKey(value.name);
    const person = typed === null || always || same ? null : typedPerson(listed, typed);
    if (person) onChange(person);
    setTyped(null);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!shown) return setOpen(true);
      setAt((current + (e.key === "ArrowDown" ? 1 : -1) + count) % count);
    } else if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      if (shown) take(current);
      else if (!unsure) onEnter?.();
    } else if (e.key === "Enter" && !always) {
      // The form around it is saved, with that name.
      settle();
    } else if (e.key === "Escape" && open) {
      // The list first, then the form around it.
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      setTyped(null);
    } else if (e.key === "Tab" && shown && typed) take(current);
  };

  return (
    <div className="a-person-field">
      <div className="a-person-input">
        <TextField
          data-autofocus={always || undefined}
          icon={UserRound}
          role="combobox"
          aria-label={label}
          aria-expanded={shown}
          aria-controls={id}
          aria-activedescendant={shown ? `${id}-${current}` : undefined}
          placeholder={t("contact.placeholder")}
          maxLength={NAME_MAX}
          invalid={Boolean(error)}
          value={typed ?? value?.name ?? ""}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            setTyped(e.target.value);
            setAt(0);
            setOpen(true);
            if (e.target.value === "" && value) onChange(null);
          }}
          onClick={() => setOpen(true)}
          onBlur={(e) => {
            // The window lost the focus, not the field: the name may be half typed.
            if (document.activeElement !== e.currentTarget) settle();
          }}
          onKeyDown={onKeyDown}
        />
        {value && !always && <IconButton icon={X} compact label={t("common.clear")} onClick={() => onChange(null)} />}
      </div>
      {error && <FieldNote tone="danger">{error}</FieldNote>}
      {shown && (
        <div
          ref={list}
          id={id}
          role="listbox"
          aria-label={label}
          className={always ? "a-people" : "a-people a-people-over a-overlay"}
          // The field keeps the keyboard.
          onPointerDown={(e) => e.preventDefault()}
        >
          {groups.map((group) => (
            // biome-ignore lint/a11y/useSemanticElements: a group of options is not a fieldset
            <div
              key={`${group.level.projectId}-${group.level.epicId}`}
              role="group"
              aria-label={places.levelLabel(t, group.level)}
            >
              {groups.length > 1 && <div className="a-people-level">{places.levelLabel(t, group.level)}</div>}
              {group.people.map(({ contact }) => {
                const index = people.findIndex((one) => one.contact === contact);
                const range = typed ? matchedRange(contact.name, typed) : null;
                return (
                  <Row key={contact.id} id={`${id}-${index}`} selected={index === current} onTake={() => take(index)}>
                    <Icon of={UserRound} />
                    <span className="a-truncate">
                      {range ? (
                        <>
                          {contact.name.slice(0, range[0])}
                          <mark>{contact.name.slice(...range)}</mark>
                          {contact.name.slice(range[1])}
                        </>
                      ) : (
                        contact.name
                      )}
                    </span>
                    <span className="a-person-detail a-truncate">{details(contact)}</span>
                  </Row>
                );
              })}
            </div>
          ))}
          {create && (
            <Row id={`${id}-${people.length}`} selected={current === people.length} onTake={() => take(people.length)}>
              <Icon of={UserRoundPlus} />
              <span className="a-truncate">{t("contact.new_named", { name: create })}</span>
              <span className="a-person-detail a-truncate">
                {t("contact.new_in", {
                  level: places.levelLabel(t, { projectId: place.projectId, epicId: null }),
                })}
              </span>
            </Row>
          )}
        </div>
      )}
    </div>
  );
}

function Row(props: { id: string; selected: boolean; onTake(): void; children: React.ReactNode }) {
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the keys are the field's, options are never focused
    <div
      id={props.id}
      role="option"
      tabIndex={-1}
      aria-selected={props.selected}
      className="a-person"
      onClick={props.onTake}
    >
      {props.children}
    </div>
  );
}

interface PopoverProps {
  label: string;
  place: Place;
  at: Anchor;
  /** The one there is now, whom Clear takes away. */
  current: Person | null;
  /** Contacts not to list: they are chosen already. */
  without?: readonly (number | null)[];
  onPick(value: Person | null): void;
  onClose(): void;
}

/** The same field on its own, for Report to. */
export function PersonPicker({ label, place, at, current, without = [], onPick, onClose }: PopoverProps) {
  const { t } = useApp();
  return (
    <Popover label={label} at={at} width={320} onClose={onClose}>
      <PersonField
        open
        label={label}
        place={place}
        value={null}
        without={without}
        onChange={(person) => {
          onClose();
          if (person && !samePerson(person, current)) onPick(person);
        }}
      />
      {current && (
        <div>
          <Button
            variant="ghost"
            compact
            onClick={() => {
              onClose();
              onPick(null);
            }}
          >
            {t("common.clear")}
          </Button>
        </div>
      )}
    </Popover>
  );
}
