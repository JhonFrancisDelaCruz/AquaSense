import React from 'react';
import Constants from 'expo-constants';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Icon from '../components/Icon';
import { useSafeTopInset } from '../components/Header';
import { getColors, useTheme } from '../constants/theme';

const LOGO_SOURCE = require('../../assets/logo.png');

const objectives = [
  'Develop a bamboo charcoal-based water filtration system.',
  'Monitor water turbidity using a turbidity sensor.',
  'Display live NTU and cleanliness results in the mobile app.',
  'Record and review historical sensor readings locally.',
  'Track manual filtration cycles.',
  'Help users observe changes in water clarity.',
];

const workflow = [
  ['Filtration', 'Water passes through the bamboo charcoal filter.'],
  ['Sensing', 'The SEN0189 sensor measures water turbidity.'],
  ['Processing', 'The ESP32-S3 calculates NTU and updates OLED + RGB LEDs.'],
  ['Connection', 'Your phone connects directly to AquaSense-ESP32 Wi-Fi.'],
  ['Monitoring', 'AquaSense displays live NTU, cleanliness %, and saves history locally.'],
];

const features = [
  ['activity', 'Real-time NTU turbidity monitoring'],
  ['droplet', '1–100% water cleanliness progress'],
  ['trend', 'Graphical sensor trend'],
  ['sliders', 'Configurable ESP32 RGB LED thresholds'],
  ['history', 'Local on-device reading history'],
  ['refresh', 'Manual filtration cycle tracking'],
  ['bell', 'Local device & cycle alerts'],
  ['wifi', '100% offline direct Wi-Fi AP'],
];

const hardware = [
  'ESP32-S3',
  'DFRobot SEN0189',
  '128×64 OLED Display',
  'RGB Status LED',
  'Bamboo Charcoal Filter',
];

const software = [
  'React Native',
  'Expo',
  'ESP32 Wi-Fi AP HTTP',
  'Arduino C++',
  'AsyncStorage',
];

const researchers = [
  'Rachel Ruiz',
  'Angelyn P. Tabuada',
  'Jake Wally S. Retardo',
  'Jhon Chinric B. Elayron',
];

const limitations = [
  'The system monitors turbidity and does not measure every water quality parameter.',
  'Turbidity readings do not independently determine drinking-water safety.',
  'Sensor calibration is necessary for meaningful measurements.',
  'Filtration cycle estimates require enough saved, completed-cycle NTU measurements.',
];

function initialsFor(name) {
  const words = name.split(/\s+/).filter((word) => word.length > 1);
  return words.length > 1
    ? `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase()
    : name.slice(0, 1).toUpperCase();
}

function appVersion() {
  return Constants.expoConfig?.version || Constants.nativeAppVersion || '1.0.0';
}

function buildNumber() {
  return Constants.nativeBuildVersion
    || Constants.expoConfig?.android?.versionCode?.toString()
    || 'Local';
}

export default function AboutScreen({ onBack }) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const topInset = useSafeTopInset();

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={[styles.content, { paddingTop: topInset + 10 }]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.topBar}>
        <Pressable
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={[styles.back, { backgroundColor: palette.card, borderColor: palette.border }]}
        >
          <Icon name="arrowLeft" size={17} color={palette.link} />
          <Text style={[styles.backText, { color: palette.link }]}>Settings</Text>
        </Pressable>
        <Text style={[styles.topVersion, { color: palette.mutedText }]}>v{appVersion()}</Text>
      </View>

      <View style={[styles.hero, { backgroundColor: palette.brandSurface }]}>
        <Image source={LOGO_SOURCE} style={styles.logoImage} resizeMode="contain" />
        <Text style={[styles.appName, { color: palette.brandText }]}>AquaSense</Text>
        <View style={styles.modePill}>
          <Text style={styles.modePillText}>OFFLINE ESP32-S3 ACCESS POINT</Text>
        </View>
        <Text style={[styles.researchTitle, { color: palette.brandText }]}>
          Bamboo Charcoal Water Filtration System with Turbidity Sensor
        </Text>
        <View style={[styles.heroDivider, { backgroundColor: palette.brandSubtext }]} />
        <Text style={[styles.institution, { color: palette.brandText }]}>
          Davao Oriental State University
        </Text>
        <Text style={[styles.department, { color: palette.brandSubtext }]}>
          Bachelor of Science in Information Technology (BSIT)
        </Text>
      </View>

      <View style={styles.specGrid}>
        {[
          ['Controller', 'ESP32-S3'],
          ['Sensor', 'NTU Turbidity'],
          ['Network', '192.168.4.1 AP'],
          ['Storage', '100% Offline'],
        ].map(([label, val]) => (
          <View key={label} style={[styles.specCard, { backgroundColor: palette.card, borderColor: palette.border }]}>
            <Text style={[styles.specLabel, { color: palette.mutedText }]}>{label.toUpperCase()}</Text>
            <Text style={[styles.specValue, { color: palette.textStrong }]}>{val}</Text>
          </View>
        ))}
      </View>

      <Section kicker="RESEARCH" title="About & Objectives" palette={palette}>
        <Card palette={palette}>
          <Text style={[styles.body, { color: palette.text }]}>
            This project focuses on a bamboo charcoal water filtration system integrated with a
            turbidity sensor. The system monitors changes in water clarity and streams live NTU
            readings directly to the AquaSense mobile application over local Wi-Fi.
          </Text>
          <View style={[styles.notice, { backgroundColor: palette.softSurface }]}>
            <Icon name="info" size={17} color={palette.link} />
            <Text style={[styles.noticeText, { color: palette.textStrong }]}>
              Turbidity readings describe water clarity; they do not prove that water is safe to drink.
            </Text>
          </View>
          <View style={[styles.groupDivider, { backgroundColor: palette.divider }]} />
          <Subheading title="Objectives" palette={palette} />
          {objectives.map((objective, index) => (
            <View
              key={objective}
              style={[
                styles.listRow,
                index < objectives.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.divider },
              ]}
            >
              <Icon name="checkCircle" size={17} color={palette.accent} />
              <Text style={[styles.listText, { color: palette.textStrong }]}>{objective}</Text>
            </View>
          ))}
        </Card>
      </Section>

      <Section kicker="ARCHITECTURE" title="How It Works" palette={palette}>
        <View style={styles.workflow}>
          {workflow.map(([title, description], index) => (
            <WorkflowStep
              key={title}
              number={index + 1}
              title={title}
              description={description}
              last={index === workflow.length - 1}
              palette={palette}
            />
          ))}
        </View>
      </Section>

      <Section kicker="CAPABILITIES" title="Features & Technologies" palette={palette}>
        <Card palette={palette}>
          {features.map(([icon, label], index) => (
            <View
              key={label}
              style={[
                styles.featureRow,
                index < features.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.divider },
              ]}
            >
              <View style={[styles.featureIcon, { backgroundColor: palette.softSurface }]}>
                <Icon name={icon} size={16} color={palette.primary} />
              </View>
              <Text style={[styles.featureText, { color: palette.textStrong }]}>{label}</Text>
            </View>
          ))}
          <View style={[styles.groupDivider, { backgroundColor: palette.divider }]} />
          <Subheading title="Hardware" palette={palette} />
          <TagList items={hardware} palette={palette} />
          <View style={[styles.groupDivider, { backgroundColor: palette.divider }]} />
          <Subheading title="Software" palette={palette} />
          <TagList items={software} palette={palette} />
        </Card>
      </Section>

      <Section kicker="TEAM" title="Project Team" palette={palette}>
        <View style={styles.people}>
          <PersonCard
            name="Jhon Francis P. Dela Cruz"
            role="Mobile Application Developer"
            description="Responsible for the AquaSense mobile application and ESP32 local integration."
            developer
            palette={palette}
          />
          <PersonCard
            name="John Mark R. Fajardo"
            role="Project Leader"
            description="Leads the AquaSense research project."
            palette={palette}
          />
          {researchers.map((name) => (
            <PersonCard key={name} name={name} role="Researcher" palette={palette} />
          ))}
        </View>
      </Section>

      <Section kicker="NOTES" title="Limitations & Version" palette={palette}>
        <Card palette={palette}>
          {limitations.map((item, index) => (
            <Limitation
              key={item}
              text={item}
              palette={palette}
              last={index === limitations.length - 1}
            />
          ))}
          <View style={[styles.groupDivider, { backgroundColor: palette.divider }]} />
          <Text style={[styles.creditTitle, { color: palette.textStrong }]}>
            AquaSense Mobile Application
          </Text>
          <Text style={[styles.creditText, { color: palette.mutedText }]}>
            Version {appVersion()} · Build {buildNumber()} · Davao Oriental State University (BSIT)
          </Text>
        </Card>
      </Section>
    </ScrollView>
  );
}

function Section({ kicker, title, palette, children }) {
  return (
    <View style={styles.section}>
      <Text style={[styles.sectionKicker, { color: palette.primary }]}>{kicker}</Text>
      <Text style={[styles.sectionTitle, { color: palette.textStrong }]}>{title}</Text>
      {children}
    </View>
  );
}

function Card({ palette, children }) {
  return (
    <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
      {children}
    </View>
  );
}

function Subheading({ title, palette }) {
  return <Text style={[styles.subheading, { color: palette.textStrong }]}>{title}</Text>;
}

function TagList({ items, palette }) {
  return (
    <View style={styles.tags}>
      {items.map((item) => (
        <View key={item} style={[styles.tag, { backgroundColor: palette.softSurface, borderColor: palette.border }]}>
          <Text style={[styles.tagText, { color: palette.textStrong }]}>{item}</Text>
        </View>
      ))}
    </View>
  );
}

function WorkflowStep({ number, title, description, last, palette }) {
  return (
    <View style={styles.workflowRow}>
      <View style={styles.markerColumn}>
        <View style={[styles.marker, { backgroundColor: palette.softSurface, borderColor: palette.border }]}>
          <Text style={[styles.markerText, { color: palette.link }]}>{number}</Text>
        </View>
        {!last ? <View style={[styles.connector, { backgroundColor: palette.border }]} /> : null}
      </View>
      <View style={[styles.workflowCard, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <Text style={[styles.workflowTitle, { color: palette.textStrong }]}>{title}</Text>
        <Text style={[styles.workflowDescription, { color: palette.mutedText }]}>{description}</Text>
      </View>
    </View>
  );
}

function PersonCard({ name, role, description, developer = false, palette }) {
  return (
    <View
      style={[
        styles.personCard,
        { backgroundColor: palette.card, borderColor: palette.border },
        developer && { borderColor: palette.accent, backgroundColor: palette.surface },
      ]}
    >
      <View style={[styles.avatar, { backgroundColor: palette.softSurface }]}>
        <Text style={[styles.avatarText, { color: palette.link }]}>{initialsFor(name)}</Text>
      </View>
      <View style={styles.personCopy}>
        <Text style={[styles.personName, { color: palette.textStrong }]}>{name}</Text>
        <Text style={[styles.personRole, { color: palette.accent }]}>{role}</Text>
        {description ? (
          <Text style={[styles.personDescription, { color: palette.mutedText }]}>{description}</Text>
        ) : null}
      </View>
    </View>
  );
}

function Limitation({ text, palette, last = false }) {
  return (
    <View style={[styles.limitation, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.divider }]}>
      <Icon name="info" size={16} color={palette.accent} />
      <Text style={[styles.listText, { color: palette.text }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 44, gap: 20 },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  back: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 99,
    borderWidth: 1,
  },
  backText: { fontSize: 13, fontWeight: '700' },
  topVersion: { fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
  hero: {
    borderRadius: 24,
    paddingHorizontal: 22,
    paddingVertical: 26,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(14,165,233,0.18)',
  },
  logoImage: { width: 88, height: 88 },
  appName: { fontSize: 27, lineHeight: 33, fontWeight: '800', letterSpacing: -0.5, marginTop: 12 },
  modePill: {
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  modePillText: { fontSize: 9, fontWeight: '800', letterSpacing: 1.1, color: '#FFFFFF' },
  researchTitle: { fontSize: 18, lineHeight: 25, fontWeight: '700', textAlign: 'center', marginTop: 14 },
  heroDivider: { height: 1, width: 46, opacity: 0.45, marginVertical: 14 },
  institution: { fontSize: 14, lineHeight: 20, fontWeight: '700', textAlign: 'center' },
  department: { fontSize: 12, lineHeight: 18, textAlign: 'center', marginTop: 3, opacity: 0.92 },
  specGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  specCard: { width: '48%', flexGrow: 1, borderRadius: 16, borderWidth: 1, padding: 13 },
  specLabel: { fontSize: 9, fontWeight: '800', letterSpacing: 1 },
  specValue: { fontSize: 14, fontWeight: '800', marginTop: 4 },
  section: { gap: 8 },
  sectionKicker: { fontSize: 10, fontWeight: '800', letterSpacing: 1.3 },
  sectionTitle: { fontSize: 18, fontWeight: '800', letterSpacing: -0.3, marginBottom: 2 },
  card: { borderRadius: 18, borderWidth: 1, padding: 16 },
  body: { fontSize: 13, lineHeight: 20 },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 12, padding: 12, marginTop: 14 },
  noticeText: { flex: 1, fontSize: 12, lineHeight: 17, fontWeight: '600' },
  groupDivider: { height: 1, marginVertical: 14 },
  subheading: { fontSize: 13, fontWeight: '700', marginBottom: 8 },
  listRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 10 },
  listText: { flex: 1, fontSize: 13, lineHeight: 19 },
  workflow: { gap: 10 },
  workflowRow: { flexDirection: 'row', alignItems: 'stretch', gap: 10 },
  markerColumn: { alignItems: 'center', width: 28 },
  marker: { width: 28, height: 28, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  markerText: { fontSize: 12, fontWeight: '800' },
  connector: { width: 2, flex: 1, marginTop: 4 },
  workflowCard: { flex: 1, borderRadius: 15, borderWidth: 1, padding: 13 },
  workflowTitle: { fontSize: 14, fontWeight: '700' },
  workflowDescription: { fontSize: 12, lineHeight: 17, marginTop: 3 },
  featureRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9 },
  featureIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  featureText: { flex: 1, fontSize: 13, fontWeight: '600' },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tag: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 99, borderWidth: 1 },
  tagText: { fontSize: 12, fontWeight: '600' },
  people: { gap: 10 },
  personCard: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 16, borderWidth: 1, padding: 14 },
  avatar: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 14, fontWeight: '800' },
  personCopy: { flex: 1 },
  personName: { fontSize: 14, fontWeight: '700' },
  personRole: { fontSize: 12, fontWeight: '600', marginTop: 2 },
  personDescription: { fontSize: 12, lineHeight: 17, marginTop: 4 },
  limitation: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 9 },
  creditTitle: { fontSize: 14, fontWeight: '700' },
  creditText: { fontSize: 12, lineHeight: 18, marginTop: 3 },
});
