import React from 'react';
import Constants from 'expo-constants';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Icon from '../components/Icon';
import { getColors, useTheme } from '../constants/theme';

const LOGO_SOURCE = require('../../assets/logo.jpg');

const objectives = [
  'Develop a bamboo charcoal-based water filtration system.',
  'Monitor water turbidity using a turbidity sensor.',
  'Display monitoring results through a mobile application.',
  'Record and review historical sensor readings.',
  'Track filtration cycles.',
  'Help users observe changes in water clarity.',
];

const workflow = [
  ['Filtration', 'Water passes through the bamboo charcoal filter.'],
  ['Sensing', 'The sensor reads water turbidity.'],
  ['Processing', 'The ESP32 calculates the sensor values.'],
  ['Connection', 'Your phone connects directly to the ESP32 over Wi-Fi.'],
  ['Monitoring', 'AquaSense shows live readings and saves history on your phone.'],
];

const features = [
  ['activity', 'Real-time turbidity monitoring'],
  ['history', 'Sensor reading history'],
  ['trend', 'Graphical monitoring'],
  ['cpu', 'Device status monitoring'],
  ['bell', 'Alerts'],
  ['refresh', 'Manual filtration cycle tracking'],
  ['wifi', 'Direct Wi-Fi connection without a router'],
];

const hardware = [
  'ESP32-S3',
  'DFRobot turbidity sensor',
  'OLED display',
  'Bamboo charcoal filtration system',
];

const software = [
  'React Native',
  'Expo',
  'ESP32 local Wi-Fi',
  'Arduino C++',
];

const researchers = [
  'Rachel Ruiz',
  'Angelyn P. Tabuada',
  'Jake Wally S. Retardo',
  'John Mark R. Fajardo',
  'Jhon Chinric B. Elayron',
];

function initialsFor(name) {
  const words = name.split(/\s+/).filter((word) => word.length > 1);
  return words.length > 1
    ? `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase()
    : name.slice(0, 1).toUpperCase();
}

function appVersion() {
  return Constants.expoConfig?.version || Constants.nativeAppVersion || 'Unavailable';
}

function buildNumber() {
  return Constants.nativeBuildVersion
    || Constants.expoConfig?.android?.versionCode?.toString()
    || 'Not configured';
}

export default function AboutScreen({ onBack }) {
  const { dark } = useTheme();
  const palette = getColors(dark);

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      <Pressable
        onPress={onBack}
        accessibilityRole="button"
        accessibilityLabel="Back"
        style={styles.back}
      >
        <Icon name="arrowLeft" size={18} color={palette.link} />
        <Text style={[styles.backText, { color: palette.link }]}>Back</Text>
      </Pressable>

      <View style={[styles.hero, { backgroundColor: palette.brandSurface }]}>
        <View style={styles.logo}>
          <Image source={LOGO_SOURCE} style={styles.logoImage} resizeMode="cover" />
        </View>
        <Text style={[styles.appName, { color: palette.brandText }]}>AquaSense</Text>
        <Text style={[styles.projectLabel, { color: palette.brandSubtext }]}>ACADEMIC RESEARCH PROJECT</Text>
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

      <Section title="About the Research" palette={palette}>
        <Text style={[styles.body, { color: palette.text }]}>
          This project focuses on a bamboo charcoal water filtration system integrated with a
          turbidity sensor. The system monitors changes in water clarity and provides sensor
          readings through the AquaSense mobile application, where users can review current and
          historical monitoring information.
        </Text>
        <View style={[styles.notice, { backgroundColor: palette.softSurface }]}>
          <Icon name="info" size={17} color={palette.link} />
          <Text style={[styles.noticeText, { color: palette.textStrong }]}>
            Turbidity readings describe water clarity; they do not prove that water is safe to drink.
          </Text>
        </View>
      </Section>

      <Section title="Research Objectives" palette={palette}>
        <Card palette={palette}>
          {objectives.map((objective, index) => (
            <View
              key={objective}
              style={[
                styles.listRow,
                index < objectives.length - 1 && { borderBottomColor: palette.divider },
              ]}
            >
              <Icon name="checkCircle" size={18} color={palette.accent} />
              <Text style={[styles.listText, { color: palette.textStrong }]}>{objective}</Text>
            </View>
          ))}
        </Card>
      </Section>

      <Section title="System Overview" palette={palette}>
        <Text style={[styles.sectionIntro, { color: palette.mutedText }]}>
          From filtration to mobile monitoring
        </Text>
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

      <Section title="System Features" palette={palette}>
        <Card palette={palette}>
          {features.map(([icon, label], index) => (
            <View
              key={label}
              style={[
                styles.featureRow,
                index < features.length - 1 && { borderBottomColor: palette.divider },
              ]}
            >
              <View style={[styles.featureIcon, { backgroundColor: palette.softSurface }]}>
                <Icon name={icon} size={17} color={palette.neutralText} />
              </View>
              <Text style={[styles.featureText, { color: palette.textStrong }]}>{label}</Text>
            </View>
          ))}
        </Card>
      </Section>

      <Section title="Hardware and Technologies" palette={palette}>
        <Card palette={palette}>
          <Subheading title="Hardware" palette={palette} />
          <TagList items={hardware} palette={palette} />
          <View style={[styles.groupDivider, { backgroundColor: palette.divider }]} />
          <Subheading title="Software" palette={palette} />
          <TagList items={software} palette={palette} />
        </Card>
      </Section>

      <Section title="Research Team" palette={palette}>
        <Text style={[styles.sectionIntro, { color: palette.mutedText }]}>
          Davao Oriental State University · BSIT
        </Text>
        <View style={styles.people}>
          {researchers.map((name) => (
            <PersonCard key={name} name={name} role="Researcher" palette={palette} />
          ))}
        </View>
      </Section>

      <Section title="Mobile Application Developer" palette={palette}>
        <PersonCard
          name="Jhon Francis P. Dela Cruz"
          role="Mobile Application and System Developer"
          description="Responsible for the AquaSense mobile application and its software integration with the monitoring system."
          developer
          palette={palette}
        />
      </Section>

      <Section title="Project Limitations" palette={palette}>
        <Card palette={palette}>
          <Limitation text="The system monitors turbidity and does not measure every water quality parameter." palette={palette} />
          <Limitation text="Turbidity readings do not independently determine drinking-water safety." palette={palette} />
          <Limitation text="Sensor calibration is necessary for meaningful measurements." palette={palette} />
          <Limitation text="Filtration cycles are manually tracked." palette={palette} last />
        </Card>
      </Section>

      <Section title="Project Credits" palette={palette}>
        <Card palette={palette}>
          <Text style={[styles.creditTitle, { color: palette.textStrong }]}>
            Bamboo Charcoal Water Filtration System with Turbidity Sensor
          </Text>
          <Text style={[styles.creditText, { color: palette.mutedText }]}>
            Davao Oriental State University
          </Text>
          <Text style={[styles.creditText, { color: palette.mutedText }]}>
            Bachelor of Science in Information Technology
          </Text>
          <View style={[styles.groupDivider, { backgroundColor: palette.divider }]} />
          <Text style={[styles.creditTitle, { color: palette.textStrong }]}>
            AquaSense Mobile Application
          </Text>
          <Text style={[styles.creditText, { color: palette.mutedText }]}>
            Version {appVersion()} · Build {buildNumber()}
          </Text>
        </Card>
      </Section>
    </ScrollView>
  );
}

function Section({ title, palette, children }) {
  return (
    <View style={styles.section}>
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
        <View key={item} style={[styles.tag, { backgroundColor: palette.softSurface }]}>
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
        <View style={[styles.marker, { backgroundColor: palette.softSurface }]}>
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
    <View style={[styles.limitation, !last && { borderBottomColor: palette.divider }]}>
      <Icon name="info" size={17} color={palette.accent} />
      <Text style={[styles.listText, { color: palette.text }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 44, gap: 25 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 34, alignSelf: 'flex-start' },
  backText: { fontSize: 13, fontWeight: '600' },
  hero: { borderRadius: 26, paddingHorizontal: 23, paddingVertical: 28, alignItems: 'center', borderWidth: 1, borderColor: 'rgba(14,165,233,0.14)' },
  logo: { width: 64, height: 64, borderRadius: 18, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  logoImage: { width: '100%', height: '100%' },
  appName: { fontSize: 27, lineHeight: 33, fontWeight: '800', letterSpacing: -0.5, marginTop: 12 },
  projectLabel: { fontSize: 10, lineHeight: 15, fontWeight: '800', letterSpacing: 1.35, marginTop: 16 },
  researchTitle: { fontSize: 21, lineHeight: 28, fontWeight: '700', textAlign: 'center', marginTop: 11 },
  heroDivider: { height: 1, width: 46, opacity: 0.55, marginVertical: 15 },
  institution: { fontSize: 14, lineHeight: 20, fontWeight: '700', textAlign: 'center' },
  department: { fontSize: 12, lineHeight: 18, textAlign: 'center', marginTop: 4, opacity: 0.94 },
  section: { gap: 11 },
  sectionTitle: { fontSize: 18, lineHeight: 25, fontWeight: '800', letterSpacing: -0.25 },
  sectionIntro: { fontSize: 12, lineHeight: 18 },
  card: { borderWidth: 1, borderRadius: 19, paddingHorizontal: 17, paddingVertical: 9 },
  body: { fontSize: 13, lineHeight: 22 },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, padding: 12, borderRadius: 12, marginTop: 3 },
  noticeText: { flex: 1, fontSize: 12, lineHeight: 17, fontWeight: '500' },
  listRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 11, borderBottomWidth: 1 },
  listText: { flex: 1, fontSize: 12, lineHeight: 18 },
  workflow: { gap: 0, marginTop: 2 },
  workflowRow: { flexDirection: 'row', alignItems: 'stretch', gap: 10 },
  markerColumn: { width: 28, alignItems: 'center' },
  marker: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  markerText: { fontSize: 12, fontWeight: '700' },
  connector: { width: 2, flex: 1, minHeight: 12, marginVertical: 3 },
  workflowCard: { flex: 1, borderWidth: 1, borderRadius: 16, paddingHorizontal: 15, paddingVertical: 13, marginBottom: 10 },
  workflowTitle: { fontSize: 12, fontWeight: '700', lineHeight: 17 },
  workflowDescription: { fontSize: 11, lineHeight: 16, marginTop: 2 },
  featureRow: { minHeight: 49, flexDirection: 'row', alignItems: 'center', gap: 11, borderBottomWidth: 1 },
  featureIcon: { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  featureText: { flex: 1, fontSize: 12, lineHeight: 17, fontWeight: '500' },
  subheading: { fontSize: 13, lineHeight: 19, fontWeight: '700', marginTop: 8, marginBottom: 8 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, paddingBottom: 11 },
  tag: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7 },
  tagText: { fontSize: 11, lineHeight: 15, fontWeight: '600' },
  groupDivider: { height: 1, marginVertical: 3 },
  people: { gap: 9 },
  personCard: { flexDirection: 'row', alignItems: 'center', gap: 13, borderWidth: 1, borderRadius: 18, padding: 15 },
  avatar: { width: 46, height: 46, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 13, fontWeight: '700' },
  personCopy: { flex: 1 },
  personName: { fontSize: 13, lineHeight: 19, fontWeight: '700' },
  personRole: { fontSize: 11, lineHeight: 16, fontWeight: '600', marginTop: 2 },
  personDescription: { fontSize: 11, lineHeight: 16, marginTop: 5 },
  limitation: { minHeight: 49, flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: 1 },
  creditTitle: { fontSize: 13, lineHeight: 19, fontWeight: '700', marginTop: 8 },
  creditText: { fontSize: 12, lineHeight: 18, marginTop: 3 },
});
