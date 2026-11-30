export type CharacterGender = 'male' | 'female';

export type CharacterBodyBuild = 'slim' | 'average' | 'athletic' | 'stocky' | 'elder';

export type CharacterHairStyle =
  | 'short_fade'
  | 'messy'
  | 'parted'
  | 'elder_receding'
  | 'ponytail'
  | 'bob'
  | 'bun'
  | 'long_wavy'
  | 'curly'
  | 'buzz'
  | 'none';

export type CharacterFacialHair = 'none' | 'stubble' | 'beard' | 'mustache';

export type CharacterTopStyle =
  | 'tshirt'
  | 'shirt_collar'
  | 'jacket_open'
  | 'hoodie'
  | 'suit_coat'
  | 'vest_tactical'
  | 'overalls'
  | 'winter_coat'
  | 'dress_top'
  | 'tank_sport';

export type CharacterBottomStyle =
  | 'jeans'
  | 'slacks'
  | 'shorts'
  | 'skirt'
  | 'leggings'
  | 'cargo'
  | 'work_pants';

export type CharacterShoeStyle = 'sneakers' | 'boots' | 'dress_shoes' | 'flats' | 'work_boots';

export type CharacterFabricPattern =
  | 'solid'
  | 'denim'
  | 'plaid'
  | 'sport_stripe'
  | 'reflective_band'
  | 'tactical_molle'
  | 'knit'
  | 'pinstripe'
  | 'leather'
  | 'paramedic_cross';

export type CharacterAccessoryId =
  | 'glasses'
  | 'sunglasses'
  | 'cap'
  | 'police_cap'
  | 'tactical_helmet'
  | 'fire_helmet'
  | 'moto_helmet'
  | 'hard_hat'
  | 'beanie'
  | 'visor'
  | 'backpack'
  | 'delivery_bag'
  | 'scarf'
  | 'tie'
  | 'duty_belt'
  | 'tool_belt'
  | 'shoulder_bag'
  | 'headphones'
  | 'stethoscope'
  | 'reflective_vest'
  | 'watch'
  | 'bandana';

export type CharacterAnimId =
  | 'idle'
  | 'walk'
  | 'run'
  | 'turn_left'
  | 'turn_right'
  | 'look_around'
  | 'wave'
  | 'talk'
  | 'sit'
  | 'stand_up'
  | 'jump'
  | 'fall'
  | 'hit_front'
  | 'hit_back'
  | 'hit_left'
  | 'hit_right'
  | 'death_front'
  | 'death_back'
  | 'death_left'
  | 'death_right'
  | 'lying_down'
  | 'enter_vehicle'
  | 'exit_vehicle'
  | 'aim_pistol'
  | 'aim_rifle'
  | 'melee_punch'
  | 'injured_idle'
  | 'injured_walk'
  | 'surrender'
  | 'police_patrol'
  | 'crouch_react';

export type ImpactDirection = 'front' | 'back' | 'left' | 'right';

export type CharacterImpactState =
  | 'none'
  | 'stagger'
  | 'airborne'
  | 'knocked_down'
  | 'getting_up'
  | 'dead';

export type CharacterLod = 'near' | 'far';

export type CharacterWeaponProp = 'none' | 'pistol' | 'smg' | 'shotgun' | 'bat';

export interface CharacterArchetype {
  id: string;
  label: string;
  role: 'civilian' | 'police' | 'firefighter' | 'paramedic' | 'worker' | 'gang' | 'player';
  gender: CharacterGender;
  build: CharacterBodyBuild;
  heightScale: number; // ~0.92..1.08 (base height = 17.6 world units)
  shoulderScale: number;
  hipScale: number;
  torsoScale: number;
  skinColor: string;
  eyeColor: string;
  lipColor: string;
  hairStyle: CharacterHairStyle;
  hairColor: string;
  facialHair: CharacterFacialHair;
  topStyle: CharacterTopStyle;
  topColor: string;
  topAccentColor: string;
  topPattern: CharacterFabricPattern;
  bottomStyle: CharacterBottomStyle;
  bottomColor: string;
  bottomPattern: CharacterFabricPattern;
  shoeStyle: CharacterShoeStyle;
  shoeColor: string;
  accessories: CharacterAccessoryId[];
  backpackColor?: string;
  hatColor?: string;
}

export interface CharacterPhysicsState {
  impactState: CharacterImpactState;
  impactDir: ImpactDirection;
  impactSeverity: number; // 0..1
  zHeight: number; // vertical height above ground (world units, Y axis in 3D)
  vz: number; // vertical velocity
  knockVx: number;
  knockVy: number;
  ragdollPitch: number;
  ragdollRoll: number;
  ragdollYawOffset: number;
  ragdollAngVelPitch: number;
  ragdollAngVelRoll: number;
  stateTimer: number;
  cooldownTimer: number;
  hasPlayedDeathAnim: boolean;
}

export interface CharacterRenderState {
  id: string;
  archetypeId: string;
  x: number;
  y: number;
  zHeight: number;
  angle: number;
  animId: CharacterAnimId;
  animTimeScale: number;
  alive: boolean;
  weaponProp: CharacterWeaponProp;
  carryUmbrella: boolean;
  umbrellaColor: number;
  hitFlash: boolean;
  ragdollPitch: number;
  ragdollRoll: number;
  ragdollYawOffset: number;
  impactState: CharacterImpactState;
}

export interface BloodBurstEvent {
  x: number;
  y: number;
  zHeight: number;
  dirX: number;
  dirY: number;
  intensity: number; // 0.2..1.5
}

export const HUMAN_BONE_NAMES = [
  'Hips',
  'Spine',
  'Chest',
  'Neck',
  'Head',
  'LeftShoulder',
  'LeftUpperArm',
  'LeftForeArm',
  'LeftHand',
  'RightShoulder',
  'RightUpperArm',
  'RightForeArm',
  'RightHand',
  'LeftThigh',
  'LeftShin',
  'LeftFoot',
  'RightThigh',
  'RightShin',
  'RightFoot',
] as const;

export type HumanBoneName = (typeof HUMAN_BONE_NAMES)[number];
