import React from 'react';
import { preferenceTopicMatches } from './preference-search';

export type PreferenceTopic = { id?: string; title?: string; keywords: string; controls: React.ReactNode };

export function PreferenceCategory({ id, title, topics, terms, open, onToggle }: {
  id: string; title: string; topics: PreferenceTopic[]; terms: readonly string[]; open: boolean; onToggle: (keepOthers: boolean) => void;
}) {
  const matches = topics.map(topic => preferenceTopicMatches(terms, title, topic.title ?? '', topic.keywords));
  return <details className="settings-group" data-settings-section={id} open={open} hidden={!matches.some(Boolean)}>
    <summary onClick={event => {
      event.preventDefault();
      onToggle(event.altKey);
    }}>{title}</summary>
    <div className="settings-group__content">
      {topics.map((topic, index) => <section className="preference-topic" key={topic.id ?? index} hidden={!matches[index]}
        data-settings-section={topic.id}>
        {topic.title && <h3 tabIndex={-1}>{topic.title}</h3>}
        {topic.controls}
      </section>)}
    </div>
  </details>;
}
