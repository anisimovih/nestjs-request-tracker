// "Requests" record action for domain entities (Order, Customer): lists tracked requests that touched the record.
import React, { useEffect, useState } from 'react';
import { ApiClient } from 'adminjs';
import { Badge, Box, Link, Table, TableBody, TableCell, TableHead, TableRow, Text } from '@adminjs/design-system';

const api = new ApiClient();

const statusColor = (code) => (code >= 500 ? 'danger' : code >= 400 ? 'secondary' : 'success');

const RelatedRequests = ({ resource, record, action }) => {
  const [requests, setRequests] = useState(null);

  useEffect(() => {
    api
      .recordAction({ resourceId: resource.id, recordId: record.id, actionName: action.name })
      .then((response) => setRequests(response.data.requests));
  }, [resource.id, record.id, action.name]);

  if (!requests) return <Text>Loading…</Text>;
  if (requests.length === 0) return <Text>No tracked requests for this record yet.</Text>;

  return (
    <Box variant="container">
      <Table>
        <TableHead>
          <TableRow>
            <TableCell>ID</TableCell>
            <TableCell>Request</TableCell>
            <TableCell>Status</TableCell>
            <TableCell>Outgoing calls</TableCell>
            <TableCell>Duration</TableCell>
            <TableCell>At</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {requests.map((r) => (
            <TableRow key={r.id}>
              <TableCell>
                <Link
                  href={`${window.location.pathname.split('/resources/')[0]}/resources/IncomingRequest/records/${r.id}/show`}
                >
                  #{r.id}
                </Link>
              </TableCell>
              <TableCell>
                {r.method} {r.url}
              </TableCell>
              <TableCell>
                <Badge variant={statusColor(r.statusCode)}>{r.statusCode}</Badge>
              </TableCell>
              <TableCell>{r.outgoingCount}</TableCell>
              <TableCell>{r.durationMs} ms</TableCell>
              <TableCell>{new Date(r.createdAt).toLocaleString()}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Box>
  );
};

export default RelatedRequests;
