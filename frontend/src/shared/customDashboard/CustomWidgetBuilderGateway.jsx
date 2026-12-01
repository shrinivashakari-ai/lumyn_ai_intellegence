/**
 * Routes custom chart creation to the Visualization Builder.
 */

import React, { useEffect } from 'react';
import { logBuilderRollout } from './builderRolloutLog';
import { ENABLE_CUSTOM_DASHBOARD } from './featureFlags';
import VisualizationBuilderV2 from './visualizationBuilder/VisualizationBuilderV2';

export default function CustomWidgetBuilderGateway(props) {
  useEffect(() => {
    logBuilderRollout('builder_engine_selected', { engine: 'v2' });
  }, []);

  if (!ENABLE_CUSTOM_DASHBOARD) {
    return null;
  }

  return <VisualizationBuilderV2 {...props} />;
}
