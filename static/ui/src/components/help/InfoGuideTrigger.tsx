import React from 'react';
import { GuideTopicId } from '../../content/userGuides';

interface Props {
  topicId: GuideTopicId;
  label: string;
  onOpenGuide: (topicId: GuideTopicId) => void;
}

export const InfoGuideTrigger: React.FC<Props> = ({
  topicId,
  label,
  onOpenGuide,
}) => {
  return (
    <button
      type="button"
      className="pz-info-trigger"
      onClick={(e) => {
        e.stopPropagation();
        onOpenGuide(topicId);
      }}
      aria-label={`Contextual help for ${label}`}
      title={`Contextual help: ${label}`}
    >
      i
    </button>
  );
};
