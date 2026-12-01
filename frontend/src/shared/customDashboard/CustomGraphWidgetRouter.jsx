import React from 'react';
import EnergyCustomGraphCard from '../../variants/customized/components/dashboard/EnergyCustomGraphCard';
import { BaseUrl as CustomizedBaseUrl } from '../../variants/customized/BaseUrl';
import { BaseUrl as BasicBaseUrl } from '../../variants/basic/BaseUrl';
import { BaseUrl as AdvancedBaseUrl } from '../../variants/advanced/BaseUrl';
import CustomAnalyticsWidget from './CustomAnalyticsWidget';
import FloorPlaybackWidget from './floorPlan/playback/FloorPlaybackWidget';
import { isFloorPlaybackWidget } from './floorPlan/playback/playbackConfig';
import { isQueryConfigWidget } from './queryWidgetModel';

const VARIANT_CLIENTS = {
  customized: CustomizedBaseUrl,
  basic: BasicBaseUrl,
  advanced: AdvancedBaseUrl,
};

/**
 * Routes custom graph widgets to semantic query, floor playback, or legacy api_path renderer.
 * Defaults shellVariant to customized so Energy dashboard chrome matches legacy cards.
 */
export default function CustomGraphWidgetRouter(props) {
  const { g } = props;
  const shellVariant = props.shellVariant || 'customized';
  const routedProps = {
    ...props,
    shellVariant,
  };

  if (isFloorPlaybackWidget(g)) {
    const client =
      props.baseUrlClient ||
      props.BaseUrl ||
      props.client ||
      VARIANT_CLIENTS[shellVariant] ||
      CustomizedBaseUrl;
    return <FloorPlaybackWidget {...routedProps} baseUrlClient={client} />;
  }

  if (isQueryConfigWidget(g)) {
    return <CustomAnalyticsWidget {...routedProps} />;
  }

  return <EnergyCustomGraphCard {...routedProps} />;
}
