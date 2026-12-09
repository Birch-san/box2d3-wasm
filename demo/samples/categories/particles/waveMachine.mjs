import {Pane} from 'https://cdn.jsdelivr.net/npm/tweakpane@4.0.5/dist/tweakpane.min.js';
import ParticleSample from "./lib/particleSample.mjs";
import settings from '../../settings.mjs';

// As the LiquidFun WaveMachine test: a box full of water rocked by a motorized revolute joint.
// The particles push on the walls of the dynamic box, and the box pushes the water back.
export default class WaveMachine extends ParticleSample{
	constructor(box2d, camera, debugDraw){
		super(box2d, camera, debugDraw);

		camera.center = { x: 0.0, y: 1.0 };
		camera.zoom = 2.5;

		const {
			b2DefaultBodyDef,
			b2CreateBody,
			b2BodyType,
			b2DefaultShapeDef,
			b2MakeOffsetBox,
			b2CreatePolygonShape,
			b2Vec2,
			b2Rot_identity,
			b2DefaultRevoluteJointDef,
			b2CreateRevoluteJoint,
			b2ParticleSystem_SetDampingStrength,
			b2ParticleFlag,
		} = this.box2d;

		const bodyDef = b2DefaultBodyDef();
		const groundId = b2CreateBody( this.m_worldId, bodyDef );

		bodyDef.type = b2BodyType.b2_dynamicBody;
		bodyDef.enableSleep = false;
		bodyDef.position.Set( 0.0, 1.0 );
		this.m_bodyId = b2CreateBody( this.m_worldId, bodyDef );

		const shapeDef = b2DefaultShapeDef();
		shapeDef.density = 5.0;
		for ( const [ hx, hy, x, y ] of [ [ 0.05, 1.0, 2.0, 0.0 ], [ 0.05, 1.0, -2.0, 0.0 ], [ 2.0, 0.05, 0.0, 1.0 ], [ 2.0, 0.05, 0.0, -1.0 ] ] )
		{
			const center = new b2Vec2( x, y );
			const box = b2MakeOffsetBox( hx, hy, center, b2Rot_identity );
			b2CreatePolygonShape( this.m_bodyId, shapeDef, box );
			box.delete();
			center.delete();
		}

		const jointDef = b2DefaultRevoluteJointDef();
		jointDef.base.bodyIdA = groundId;
		jointDef.base.bodyIdB = this.m_bodyId;
		jointDef.base.localFrameA.p.Set( 0.0, 1.0 );
		jointDef.base.localFrameB.p.Set( 0.0, 0.0 );
		jointDef.enableMotor = true;
		jointDef.maxMotorTorque = 1.0e7;
		jointDef.motorSpeed = 0.0;
		this.m_jointId = b2CreateRevoluteJoint( this.m_worldId, jointDef );

		this.CreateSystem( 0.04 );
		b2ParticleSystem_SetDampingStrength( this.m_systemId, 0.2 );
		this.CreateBox( 0.0, 1.0, 1.8, 0.6, b2ParticleFlag.b2_waterParticle, 0, [ 40, 120, 255 ] );

		this.m_time = 0.0;
		this.m_amplitude = 0.05;

		bodyDef.delete();
		shapeDef.delete();
		jointDef.delete();

		this.CreateUI();
	}

	Step(){
		const { b2RevoluteJoint_SetTargetMotorSpeed } = this.box2d;

		const timeStep = settings.hertz > 0.0 ? 1.0 / settings.hertz : 0.0;
		if ( settings.pause == false || settings.singleStep )
		{
			b2RevoluteJoint_SetTargetMotorSpeed( this.m_jointId, this.m_amplitude * Math.cos( this.m_time ) * Math.PI );
			this.m_time += timeStep;
		}

		super.Step();
	}

	CreateUI(){
		const container = document.getElementById('sample-settings');

		if(this.pane){
			this.pane.dispose();
		}

		this.pane = new Pane({
			title: 'Sample Settings',
			expanded: true,
			container
		});

		const PARAMS = { amplitude: this.m_amplitude };

		this.pane.addBinding(PARAMS, 'amplitude', {
			step: 0.01,
			min: 0.0,
			max: 0.2,
		}).on('change', event => {
			this.m_amplitude = event.value;
		});
	}
}
