import { Fragment, memo, type ReactNode } from 'react';
import { parseMessage, type Inline, type MentionTarget } from '../lib/richtext.ts';

function renderInline(nodes: Inline[], meId: string | undefined, onMention?: (userId: string) => void): ReactNode {
  return nodes.map((node, index) => {
    switch (node.type) {
      case 'text':
        return <Fragment key={index}>{node.text}</Fragment>;
      case 'bold':
        return <b key={index}>{renderInline(node.children, meId, onMention)}</b>;
      case 'italic':
        return <i key={index}>{renderInline(node.children, meId, onMention)}</i>;
      case 'strike':
        return <s key={index}>{renderInline(node.children, meId, onMention)}</s>;
      case 'code':
        return <code key={index}>{node.text}</code>;
      case 'link':
        return (
          <a key={index} href={node.href} target="_blank" rel="noopener noreferrer nofollow">
            {node.href}
          </a>
        );
      case 'mention': {
        const { userId, label } = node;
        const className = `mention ${userId === null || userId === meId ? 'me' : ''}`;
        return userId && onMention ? (
          <button key={index} type="button" className={className} onClick={() => onMention(userId)}>@{label}</button>
        ) : (
          <span key={index} className={className}>@{label}</span>
        );
      }
    }
  });
}

export const RichText = memo(function RichText({ body, mentions, meId, onMention }: { body: string; mentions?: MentionTarget[]; meId?: string; onMention?: (userId: string) => void }) {
  const blocks = parseMessage(body, mentions);
  return (
    <>
      {blocks.map((block, index) => {
        if (block.type === 'code') return <pre key={index}>{block.text}</pre>;
        if (block.type === 'quote') {
          return (
            <blockquote key={index}>
              {block.lines.map((line, row) => <div key={row}>{renderInline(line, meId, onMention)}</div>)}
            </blockquote>
          );
        }
        if (block.type === 'list') {
          return <ul key={index}>{block.items.map((item, row) => <li key={row}>{renderInline(item, meId, onMention)}</li>)}</ul>;
        }
        return (
          <Fragment key={index}>
            {renderInline(block.children, meId, onMention)}
            {blocks[index + 1]?.type === 'line' ? '\n' : null}
          </Fragment>
        );
      })}
    </>
  );
});
