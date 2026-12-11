// Shared code for the particle samples (ports of the scenes in box2d/shared/particle_scenes.c, which
// follow the LiquidFun testbed). This lives in lib/ so the menu generator (node_generate.mjs) does not
// pick it up as a sample.
//
// The debug draw renderer draws the particles: b2World_Draw hands each particle system to the
// DebugDrawCommandBuffer in one call, and demo/utils/debugDraw.mjs renders them from typed array views.
import Sample from "../../../sample.mjs";

export default class ParticleSample extends Sample{
	constructor(box2d, camera, debugDraw){
		super(box2d, camera, debugDraw);

		camera.center = { x: 0.0, y: 2.0 };
		camera.zoom = 2.6;

		this.m_systemId = null;
		// a small deterministic random generator, as particle_scenes.c
		this.m_random = 12345;
	}

	Random(lower, upper){
		this.m_random = ( Math.imul( 1664525, this.m_random ) + 1013904223 ) >>> 0;
		const unit = ( this.m_random >>> 8 ) / 16777216;
		return lower + ( upper - lower ) * unit;
	}

	// A closed static box with interior [-halfWidth, halfWidth] x [0, height]
	CreateContainer(halfWidth, height){
		const {
			b2DefaultBodyDef,
			b2CreateBody,
			b2DefaultShapeDef,
			b2MakeOffsetBox,
			b2CreatePolygonShape,
			b2Vec2,
			b2Rot_identity,
		} = this.box2d;

		const bodyDef = b2DefaultBodyDef();
		const bodyId = b2CreateBody( this.m_worldId, bodyDef );
		const shapeDef = b2DefaultShapeDef();

		const t = 0.25;
		const boxes = [
			[ halfWidth + t, 0.5 * t, 0.0, -0.5 * t ],
			[ halfWidth + t, 0.5 * t, 0.0, height + 0.5 * t ],
			[ 0.5 * t, 0.5 * height + t, -halfWidth - 0.5 * t, 0.5 * height ],
			[ 0.5 * t, 0.5 * height + t, halfWidth + 0.5 * t, 0.5 * height ],
		];
		for ( const [ hx, hy, x, y ] of boxes )
		{
			const center = new b2Vec2( x, y );
			const box = b2MakeOffsetBox( hx, hy, center, b2Rot_identity );
			b2CreatePolygonShape( bodyId, shapeDef, box );
			box.delete();
			center.delete();
		}

		bodyDef.delete();
		shapeDef.delete();
		return bodyId;
	}

	// configure(def) may change the b2ParticleSystemDef before the system is created
	CreateSystem(radius, configure){
		const { b2DefaultParticleSystemDef, b2CreateParticleSystem } = this.box2d;

		const systemDef = b2DefaultParticleSystemDef();
		systemDef.radius = radius;
		configure?.( systemDef );
		this.m_systemId = b2CreateParticleSystem( this.m_worldId, systemDef );
		systemDef.delete();
		return this.m_systemId;
	}

	// configure(def) may change the b2ParticleGroupDef before the group is created
	CreateGroup(shape, x, y, flags, groupFlags, color, configure){
		const { b2DefaultParticleGroupDef, b2CreateParticleGroup } = this.box2d;

		const groupDef = b2DefaultParticleGroupDef();
		if ( shape )
		{
			groupDef.shape = shape;
		}
		groupDef.position.Set( x, y );
		groupDef.flags = flags;
		groupDef.groupFlags = groupFlags;
		groupDef.color.Set( color[0], color[1], color[2], 255 );
		configure?.( groupDef );
		const groupId = b2CreateParticleGroup( this.m_systemId, groupDef );
		groupDef.delete();
		return groupId;
	}

	CreateBox(x, y, halfWidth, halfHeight, flags, groupFlags, color, configure){
		const { b2MakeBox, b2MakePolygonProxy } = this.box2d;

		const box = b2MakeBox( halfWidth, halfHeight );
		const proxy = b2MakePolygonProxy( box );
		const groupId = this.CreateGroup( proxy, x, y, flags, groupFlags, color, configure );
		proxy.delete();
		box.delete();
		return groupId;
	}

	CreateCircle(x, y, radius, flags, groupFlags, color, configure){
		const { b2MakeProxy, b2Vec2_zero } = this.box2d;

		const proxy = b2MakeProxy( b2Vec2_zero, 1, radius );
		const groupId = this.CreateGroup( proxy, x, y, flags, groupFlags, color, configure );
		proxy.delete();
		return groupId;
	}

	CreateDynamicBox(x, y, halfWidth, halfHeight, density){
		const {
			b2DefaultBodyDef,
			b2CreateBody,
			b2DefaultShapeDef,
			b2MakeBox,
			b2CreatePolygonShape,
			b2BodyType,
		} = this.box2d;

		const bodyDef = b2DefaultBodyDef();
		bodyDef.type = b2BodyType.b2_dynamicBody;
		bodyDef.position.Set( x, y );
		const bodyId = b2CreateBody( this.m_worldId, bodyDef );
		const shapeDef = b2DefaultShapeDef();
		shapeDef.density = density;
		const box = b2MakeBox( halfWidth, halfHeight );
		b2CreatePolygonShape( bodyId, shapeDef, box );
		box.delete();
		shapeDef.delete();
		bodyDef.delete();
		return bodyId;
	}

	UpdateUI(DrawString, m_textLine){
		const {
			b2ParticleSystem_IsValid,
			b2ParticleSystem_GetParticleCount,
			b2ParticleSystem_GetParticleGroupCount,
			b2ParticleSystem_GetContactCount,
			b2ParticleSystem_GetBodyContactCount,
		} = this.box2d;

		if ( this.m_systemId !== null && b2ParticleSystem_IsValid( this.m_systemId ) )
		{
			const id = this.m_systemId;
			m_textLine = DrawString(5, m_textLine, `particles ${b2ParticleSystem_GetParticleCount( id )}, groups ${b2ParticleSystem_GetParticleGroupCount( id )}, contacts ${b2ParticleSystem_GetContactCount( id )}, body contacts ${b2ParticleSystem_GetBodyContactCount( id )}`);
		}
		return super.UpdateUI(DrawString, m_textLine);
	}

	Destroy(){
		super.Destroy();
		this.Despawn();

		if (this.pane){
			this.pane.dispose();
			this.pane = null;
		}
	}
}
