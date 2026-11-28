import { Button, Section, Text } from '@react-email/components';
import * as React from 'react';
import { Layout, bodyTextStyle, buttonStyle, headingStyle } from './Layout.js';

interface AgentAlertEmailProps {
  body: string;
  caseUrl: string;
  contractorName?: string;
  contractorPhone?: string;
}

export const AgentAlertEmail: React.FC<AgentAlertEmailProps> = ({
  body,
  caseUrl,
  contractorName,
  contractorPhone,
}) => (
  <Layout previewText="Cohold agent alert">
    <Text style={headingStyle}>Urgent: needs your attention</Text>
    <Text style={{ ...bodyTextStyle, whiteSpace: 'pre-wrap' }}>{body}</Text>
    {contractorName && (
      <Text style={bodyTextStyle}>
        Top contractor: {contractorName}
        {contractorPhone ? `, call ${contractorPhone}` : ''}
      </Text>
    )}
    <Section style={{ textAlign: 'center', margin: '24px 0' }}>
      <Button href={caseUrl} style={buttonStyle}>
        Open in Cohold
      </Button>
    </Section>
  </Layout>
);

export default AgentAlertEmail;
