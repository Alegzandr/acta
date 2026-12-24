import { UserRound, X } from "lucide-react";
import type { Place } from "../../core/model.ts";
import { useApp } from "../context.ts";
import { Button, IconButton } from "../design/index.ts";
import { type Anchor, Popover } from "../markdown/popover.tsx";
import type { Person } from "../people.ts";
import { PersonField } from "../pickers/person-field.tsx";
import { PEOPLE_MAX } from "./model.ts";
import "./transcripts.css";

interface Props<P extends Person> {
  at: Anchor;
  place: Place;
  people: readonly P[];
  onOpen?(person: P): void;
  onAdd(person: Person): void;
  onTakeOff(person: P): void;
  onClose(): void;
}

/** Who was there: each can be taken off, and more are added by typing. It stays open. */
export function PeoplePopover<P extends Person>(props: Props<P>) {
  const { at, place, people, onOpen, onAdd, onTakeOff, onClose } = props;
  const { t } = useApp();
  return (
    <Popover label={t("transcript.people")} at={at} width={320} onClose={onClose}>
      {people.length > 0 && (
        <ul className="r-people">
          {people.map((person) => (
            <li key={person.id ?? person.name}>
              {onOpen ? (
                <Button variant="ghost" compact icon={UserRound} onClick={() => onOpen(person)}>
                  <span className="a-truncate">{person.name}</span>
                </Button>
              ) : (
                <span className="r-person a-truncate">{person.name}</span>
              )}
              <IconButton icon={X} compact label={t("attach.remove")} onClick={() => onTakeOff(person)} />
            </li>
          ))}
        </ul>
      )}
      {people.length < PEOPLE_MAX && (
        <PersonField
          open
          label={t("transcript.add_person")}
          place={place}
          value={null}
          without={people.map(({ id }) => id)}
          onChange={(person) => person && onAdd(person)}
        />
      )}
    </Popover>
  );
}
