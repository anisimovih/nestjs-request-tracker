// Show component for Json columns. AdminJS flattens objects into `params`, so unflatten first.
import React from 'react';
import { flat } from 'adminjs';
import { Box, Label } from '@adminjs/design-system';

const JsonViewer = ({ property, record, where }) => {
  const value = flat.get(record.params, property.path);
  if (value === undefined || value === null)
    return where === 'show' ? (
      <Box mb="xl">
        <Label>{property.label}</Label>-
      </Box>
    ) : null;
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return (
    <Box mb="xl">
      <Label>{property.label}</Label>
      <pre
        style={{
          margin: 0,
          padding: 12,
          background: '#f6f8fa',
          borderRadius: 4,
          fontSize: 12,
          overflowX: 'auto',
          maxHeight: 400,
        }}
      >
        {text}
      </pre>
    </Box>
  );
};

export default JsonViewer;
